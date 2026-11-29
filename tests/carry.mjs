// Carried proposals (Buster, 2026-11-29: "passed proposals must never be returned; the night implements them with its best interpretation"), over the real Worker.
// A proposal that passed on an earlier ballot and came back not_applied is put back to passed (the moderator's `carry` route), renumbered when its new rule's number is
// taken, and the next night applies it first. Every query that feeds or settles a night must see it: the job, the claim, the count (a night with only a carried item
// still has work), the wait and the timeout, the closing of the day, the enactment (points, the site's own actions), the outcome notices and the board's list.
// Also the moderator's History notice, and the scripts (dry run by default). Run: npm test. Real `wrangler dev`, LOCAL D1 only; the clock is a dev_controls row.
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { ROOT, client, createGame, d1, join, migrate, newState, freePort, startRulesStub, startServer } from "./lib.mjs";
import { DEADLINE_REASON } from "../src/lib/votes.js";
import { ENACTED_TONIGHT_SQL, RULE_AGES_SQL, carriedLine, nightDecidedBinds, nightPending } from "../src/lib/carry.js";
import { describe as describeCarry, run as runCarry } from "../scripts/carry-proposals.mjs";

let pass = 0, fail = 0;
const check = (name, ok, detail = "") => {
  if (ok) { pass++; console.log(`  ok    ${name}`); } else { fail++; console.log(`  FAIL  ${name}${detail ? "  -> " + detail : ""}`); }
};
const J = JSON.stringify;
const SRV_PORT = await freePort();
const TOKEN = "carry-token-0123456789abcdefgh";
const SHA1 = "a".repeat(40), SHA2 = "b".repeat(40);
let srv = null, stub = null;
const state = newState();

console.log("the fragments and the History line (pure)");
check("nightPending is passed on this ballot or an earlier one, with an alias when asked", nightPending() === "status = 'passed' AND day_ballot <= ?" && nightPending("q.") === "q.status = 'passed' AND q.day_ballot <= ?");
check("the line says what happened, that it carries to tonight, and (when renumbered) that the words are as voted", /^P27 passed on day 5 but could not be applied\. It carries to tonight and is applied first, with no new vote\.$/.test(carriedLine({ number: 27, ballotDay: 5, renumber: null }))
  && /voted as new rule 205, which is already a rule; it takes rule 206 instead, and its words are exactly as voted\.$/.test(carriedLine({ number: 27, ballotDay: 5, renumber: { from: "205", to: "206", why: "which is already a rule" } })));

try {
  migrate(state);
  stub = await startRulesStub(await freePort(), { "/busterbenson/cry/main/RULES.md": "# Rules\n" });
  const g = await createGame(state, { slug: "cry", name: "Cry", max: 6, rulesBase: stub.base, repo: "busterbenson/cry" });
  d1(state, "CREATE TABLE IF NOT EXISTS dev_controls (key TEXT PRIMARY KEY, value TEXT)");
  const dev = (k, v) => d1(state, `INSERT INTO dev_controls (key, value) VALUES ('${k}', '${v}') ON CONFLICT (key) DO UPDATE SET value = excluded.value`);
  dev("clock", "2026-11-10T19:00:00.000Z");
  srv = await startServer(state, SRV_PORT, ["DEV_MODE=1", `SITE_URL=http://localhost:${SRV_PORT}`, `RULES_BASE_URL=${stub.base}`]);
  const A = srv.base;
  const gid = d1(state, "SELECT id FROM games WHERE slug = 'cry'")[0].id;
  const names = ["Ana", "Bo", "Cy"];
  for (let i = 0; i < 3; i++) await join(A, "cry", g.code, { email: `${names[i].toLowerCase()}@example.com`, name: names[i], color: ["teal", "cobalt", "jade"][i] });
  const id = Object.fromEntries(names.map((n) => [n, d1(state, `SELECT id FROM players WHERE game_id = '${gid}' AND display_name = '${n}'`)[0].id]));
  const score = (n) => d1(state, `SELECT score FROM players WHERE id = '${id[n]}'`)[0].score;
  const cron = async () => { const go = () => fetch(`${A}/__scheduled?cron=*/5+*+*+*+*`, { signal: AbortSignal.timeout(20000) }); const r = await go().catch(() => go()); await r.text(); return r.status; };
  const day = (n) => d1(state, `SELECT n, status, ends_at, deadline_at, commit_sha FROM days WHERE game_id = '${gid}' AND n = ${n}`)[0];
  const game = () => d1(state, `SELECT status, day, phase, rules_day FROM games WHERE id = '${gid}'`)[0];
  const prop = (n) => d1(state, `SELECT number, kind, status, rev, new_num, draft_head, after_text, commit_sha, apply_seq, not_applied_reason, fixes, day_ballot FROM proposals WHERE game_id = '${gid}' AND number = ${n}`)[0];
  const events = (kind) => d1(state, `SELECT text, day, phase, player_id FROM events WHERE game_id = '${gid}' AND kind = '${kind}' ORDER BY id`);
  const plus = (iso, min) => new Date(Date.parse(iso) + min * 60_000).toISOString();
  const midnight = async () => { const d = day(game().day); dev("clock", plus(d.ends_at, 1)); await cron(); return day(d.n); };
  const modRaw = (method, path, body, token = TOKEN) => (async () => { const go = () => fetch(`${A}/cry/api/moderator/${path}`, { method, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body ? { "content-type": "application/json" } : {}) }, body: body ? J(body) : undefined, signal: AbortSignal.timeout(20000) }); const r = await go().catch(() => go()); return { status: r.status, data: await r.json().catch(() => null) }; })();
  const withSeq = (body) => (body?.outcomes && body.outcomes.every((o) => o && !("seq" in o)) ? { ...body, outcomes: body.outcomes.map((o, i) => ({ ...o, seq: i + 1 })) } : body);
  const mod = (method, path, body, token) => modRaw(method, path, withSeq(body), token);
  const outcomes = (n) => d1(state, `SELECT p.display_name AS who FROM notifications x JOIN players p ON p.id = x.player_id WHERE x.game_id = '${gid}' AND x.kind = 'proposal_outcome' AND x.id LIKE 'outcome-' || (SELECT id FROM proposals WHERE game_id = '${gid}' AND number = ${n}) || '-%' ORDER BY p.display_name`).map((r) => r.who);
  const returned = (n) => d1(state, `SELECT id FROM notifications WHERE game_id = '${gid}' AND (id LIKE 'returned-%-not-applied-c${n}' OR id LIKE 'returned-%-outcome-c${n}-%') ORDER BY id`).map((r) => r.id);

  d1(state, `UPDATE games SET status = 'playing', moderator_token_hash = '${createHash("sha256").update(TOKEN).digest("hex")}' WHERE id = '${gid}'`);
  await client(A).get("/cry/api/day");
  await midnight(); await midnight(); // day 1 and day 2 have no ballot: both close at once, and day 3 is open
  check("day 3 is open", game().day === 3 && game().phase === "open" && day(3).status === "open", J([game(), day(3)]));

  // Passed on day 2's ballot, then sent back by the night (P1 and P3 add a rule numbered 401, which is taken; P2 amends; P6 is an action; P4 failed and P5 was enacted).
  const INS = `INSERT INTO proposals (id, game_id, number, player_id, day_proposed, day_ballot, kind, scope, target, new_num, words, title, draft_head, before_text, after_text, drafted_by, base_sha, mark, status, needed, electorate, created_at, confirmed_at, decided_at, not_applied_reason, commit_sha, apply_seq, fixes, yes, no, absent, action)`;
  const row = (n, who, kind, target, newNum, status, extra = {}) => `('c${n}', '${gid}', ${n}, '${id[who]}', 1, 2, '${kind}', '${kind === "add" ? "block" : "rule"}', '${target}', ${newNum ? `'${newNum}'` : "NULL"}, 'words of P${n}', 'Title ${n}', ${newNum ? `'Add rule ${newNum} to block ${target}:'` : `'Change ${target}'`}, 'b', ${newNum ? `'${newNum}.1 words of P${n}'` : "'a'"}, 'model', 's', 'majority', '${status}', 2, 3, 'x', 'x', '2026-11-10T08:00:00.000Z', ${status === "not_applied" ? `'${extra.reason ?? "its checks failed"}'` : "NULL"}, ${extra.commit ? `'${extra.commit}'` : "NULL"}, ${extra.seq ?? "NULL"}, ${status === "not_applied" ? `'["Split it."]'` : "NULL"}, 3, 0, 0, ${extra.action ? `'${extra.action}'` : "NULL"})`;
  const act = J({ type: "grant", name: "Grant points", rule: 901, touches: [401, 402], params: { to: id.Cy, amount: 4 }, shown: [["To", "Cy"], ["Points", "4"]] });
  d1(state, `${INS} VALUES ${[
    row(1, "Ana", "add", "400", "401", "not_applied", { reason: "rule 401 is taken", commit: SHA1, seq: 1 }),
    row(2, "Bo", "amend", "402.1", null, "not_applied", { reason: "its checks failed" }),
    row(3, "Cy", "add", "400", "401", "not_applied", { reason: "rule 401 is taken" }),
    row(4, "Ana", "amend", "402.1", null, "failed"),
    row(5, "Bo", "amend", "402.1", null, "enacted"),
    row(6, "Ana", "action", "901", null, "not_applied", { reason: "refused after a rule changed", action: act }),
  ].join(", ")}`);
  // What each was told when it came back: the proposer's "not applied" notice, and the others' outcome notice.
  const note = (nid, who, kind) => `('${nid}', '${gid}', '${id[who]}', '${kind}', 'old', '/cry/', '2026-11-10T08:00:00.000Z')`;
  d1(state, `INSERT INTO notifications (id, game_id, player_id, kind, body, link, created_at) VALUES ${[
    note("not-applied-c2", "Bo", "not_applied"), note(`outcome-c2-${id.Ana}`, "Ana", "proposal_outcome"), note(`outcome-c2-${id.Cy}`, "Cy", "proposal_outcome"),
    note("not-applied-c3", "Cy", "not_applied"),
  ].join(", ")}`);

  console.log("the carry route");
  check("no token, a wrong token: 401 with no detail, on the plan, the carry and the notice", (await modRaw("GET", "carry?numbers=1", null, null)).status === 401 && (await modRaw("POST", "carry", { numbers: [1], apply: true }, "wrong-token-0123456789abcdef")).status === 401 && (await modRaw("POST", "notice", { body: "x" }, null)).status === 401);
  const plan = await modRaw("GET", "carry?numbers=1,2,3,4,5,6");
  const it = (n) => plan.data?.items?.find((i) => i.number === n);
  check("the plan (a read) says which can be carried and which not, and why: P4 failed and P5 is enacted are refused", plan.status === 200 && plan.data.applied === false && [1, 2, 3, 6].every((n) => it(n)?.ok) && !it(4).ok && /is failed/.test(it(4).why) && !it(5).ok && /is enacted/.test(it(5).why), J(plan.data));
  check("a new rule whose number is taken is renumbered in the plan: P1 takes 405, and P3 (also 401) the next, 406; P2 and the action keep what they have", it(1).renumber?.to === "405" && it(3).renumber?.to === "406" && it(2).renumber === null && it(6).renumber === null && /^Add rule 405 to block 400:/.test(it(1).renumber.head) && it(1).renumber.after_text === "405.1 words of P1", J([it(1), it(3)]));
  check("the plan wrote nothing: all four still not_applied, no History line", [1, 2, 3, 6].every((n) => prop(n).status === "not_applied") && events("proposal_carried").length === 0 && prop(1).new_num === "401");
  const dry = await modRaw("POST", "carry", { numbers: [1, 2, 3] });
  check("a POST without apply is the dry run too", dry.status === 200 && dry.data.applied === false && prop(1).status === "not_applied");
  const mixed = await modRaw("POST", "carry", { numbers: [1, 4], apply: true });
  check("one that cannot be carried refuses the whole call (409, with the reasons), and nothing is written", mixed.status === 409 && /is failed/.test(mixed.data.problems[0]) && prop(1).status === "not_applied" && events("proposal_carried").length === 0, J(mixed.data));
  check("bad input is a 400: no numbers, a word, more than twenty", (await modRaw("POST", "carry", { numbers: [] })).status === 400 && (await modRaw("POST", "carry", { numbers: ["x"] })).status === 400 && (await modRaw("GET", "carry")).status === 400);
  const done = await modRaw("POST", "carry", { numbers: [1, 2, 3, 6], apply: true });
  check("carrying 1, 2, 3 and the action: 200, all four passed again on their own ballot", done.status === 200 && done.data.applied === true && [1, 2, 3, 6].every((n) => prop(n).status === "passed" && prop(n).day_ballot === 2), J(done.data));
  check("nothing is left of the night it came back from: no reason, no fixes, no commit, no place in that night's order", [1, 2, 3, 6].every((n) => prop(n).not_applied_reason === null && prop(n).fixes === null && prop(n).commit_sha === null && prop(n).apply_seq === null), J(prop(1)));
  check("the renumbered adds are stored as 405 and 406 with the number in the slip and the text, words as voted; the others are untouched", prop(1).new_num === "405" && prop(1).draft_head === "Add rule 405 to block 400:" && prop(1).after_text === "405.1 words of P1" && prop(3).new_num === "406" && prop(3).after_text === "406.1 words of P3" && prop(2).new_num === null, J([prop(1), prop(3)]));
  const lines = events("proposal_carried");
  check("History: one line each, day phase, to the proposer, in plain words, with the renumber said for P1 and P3 only", lines.length === 4 && lines.every((l) => l.day === 3 && l.phase === "day" && /carries to tonight and is applied first, with no new vote\./.test(l.text))
    && /^P1 passed on day 2 but could not be applied\..*voted as new rule 401, which is already a rule; it takes rule 405 instead, and its words are exactly as voted\.$/.test(lines[0].text) && !/instead/.test(lines[1].text) && /takes rule 406 instead/.test(lines[2].text), J(lines));
  check("what the proposer and the others were told when it came back is kept under a new id (returned-<time>-<old id>), so tonight's notices can be written", returned(2).length === 3 && returned(2).every((x) => x.startsWith("returned-")) && returned(3).length === 1 && returned(3)[0].startsWith("returned-"), J([returned(2), returned(3)]));
  check("the renamed notices are marked read and emailed, so the stale 'returned' text is never delivered now", d1(state, `SELECT COUNT(*) AS n FROM notifications WHERE game_id = '${gid}' AND id LIKE 'returned-%' AND (read_at IS NULL OR emailed_at IS NULL)`)[0].n === 0);
  const again = await modRaw("POST", "carry", { numbers: [1], apply: true });
  check("carrying one that is already passed is refused (409): a second run changes nothing", again.status === 409 && /is passed/.test(again.data.problems[0]) && events("proposal_carried").length === 4);

  console.log("the moderator's notice");
  check("a notice is a plain sentence in History, as the moderator, no player", (await modRaw("POST", "notice", { body: "The moderator made a change to the rules by hand: rule 107.10 now says a rule can be in the rules and do nothing until its code exists." })).status === 200
    && events("moderator_notice").length === 1 && events("moderator_notice")[0].player_id === null && events("moderator_notice")[0].day === 3, J(events("moderator_notice")));
  await modRaw("POST", "notice", { body: "The moderator made a change to the rules by hand: rule 107.10 now says a rule can be in the rules and do nothing until its code exists." });
  check("the same sentence on the same day is written once; an empty or an over-long one is a 400", events("moderator_notice").length === 1 && (await modRaw("POST", "notice", { body: "  " })).status === 400 && (await modRaw("POST", "notice", { body: "x".repeat(601) })).status === 400 && (await modRaw("POST", "notice", {})).status === 400);

  // Day 3's own ballot, one proposal by Ana (P7), then the night.
  d1(state, `${INS} VALUES ('c7', '${gid}', 7, '${id.Ana}', 2, 3, 'amend', 'rule', '402.1', NULL, 'words of P7', 'Title 7', 'Change 402.1', 'b', 'a', 'model', 's', 'majority', 'on_ballot', 2, 3, 'x', 'x', NULL, NULL, NULL, NULL, NULL, 3, 0, 0, NULL)`);
  d1(state, names.map((v) => `INSERT INTO votes (game_id, proposal_id, player_id, day, vote, cast_at, updated_at) VALUES ('${gid}', 'c7', '${id[v]}', 3, 'yes', 'x', 'x')`).join("; "));
  const d3 = await midnight();
  check("the count: day 3 goes to processing (it has night work), P7 passed on its own ballot", d3.status === "processing" && prop(7).status === "passed", J([d3, prop(7)]));

  console.log("the night sees the carried proposals");
  const pend = await mod("GET", "pending");
  check("pending lists them, the older ballot first (P1, P2, P3 by the game's own order, then P7), each with its ballot day; the action is the site's own and is not listed", pend.status === 200 && J(pend.data.job.passed.map((p) => p.number)) === J([1, 2, 3, 7]) && J(pend.data.job.passed.map((p) => p.day_ballot)) === J([2, 2, 2, 3]) && pend.data.job.passed[0].new_num === "405" && pend.data.job.passed[0].draft_head === "Add rule 405 to block 400:" && pend.data.job.passed[0].after_text === "405.1 words of P1", J(pend.data.job?.passed?.map((p) => [p.number, p.day_ballot])));
  check("it no longer lists them as returned", pend.data.not_applied.every((x) => ![1, 2, 3, 6].includes(x.number)), J(pend.data.not_applied));
  const missing = await mod("POST", "days/3/claim", { sha: SHA1, outcomes: [{ number: 7, applied: true, commit: SHA1 }] });
  check("a claim has to name every carried proposal too: 400, the day still processing", missing.status === 400 && day(3).status === "processing", J(missing));
  const badNum = await mod("POST", "days/3/claim", { sha: SHA1, outcomes: [
    { number: 1, applied: true, commit: SHA1 }, { number: 2, applied: true, commit: SHA1, new_num: "407", draft_head: "x", after_text: "407.1 y" }, { number: 3, applied: true, commit: SHA1 }, { number: 7, applied: true, commit: SHA1 }] });
  check("a night-time renumber is only for an add (P2 is an amend): 400, nothing claimed", badNum.status === 400 && /new_num is for an add only/.test(badNum.data.error) && day(3).status === "processing", J(badNum));
  // The night found 405 taken (rule 107.9) and applied P1 as 407: the claim stores it.
  const claim = await mod("POST", "days/3/claim", { sha: SHA1, outcomes: [
    { number: 1, applied: true, commit: SHA1, new_num: "407", draft_head: "Add rule 407 to block 400:", after_text: "407.1 words of P1" }, { number: 2, applied: true, commit: SHA1 }, { number: 3, applied: false, reason: "its tests could not be made to pass", fixes: ["Make it smaller."] }, { number: 7, applied: true, commit: SHA1 }] });
  check("the claim naming them (older ballot first) is accepted: the day is deploying", claim.status === 200 && day(3).status === "deploying" && prop(1).commit_sha === SHA1 && prop(1).apply_seq === 1 && prop(3).status === "not_applied" && prop(3).not_applied_reason === "its tests could not be made to pass", J([claim, prop(1)]));
  check("the claim stored the number the night gave P1 (407), with its head and text, and left the others' alone", prop(1).new_num === "407" && prop(1).draft_head === "Add rule 407 to block 400:" && prop(1).after_text === "407.1 words of P1" && prop(3).new_num === "406", J([prop(1), prop(3)]));
  const before = { Ana: score("Ana"), Bo: score("Bo"), Cy: score("Cy") };
  await cron();
  check("deploying, not live yet: the lock stays and nothing is enacted, the action included", day(3).status === "deploying" && prop(1).status === "passed" && prop(6).status === "passed" && score("Ana") === before.Ana);
  dev("bundle_sha:cry", SHA1);
  await cron();
  check("live: P1, P2 and P7 are enacted (a revision each), P3 stays not applied with its new reason, the action is enacted by the site", ["1", "2", "7", "6"].every((n) => prop(Number(n)).status === "enacted") && prop(1).rev === 1 && prop(3).status === "not_applied", J([1, 2, 3, 6, 7].map(prop)));
  check("points: each applied carried proposal gives its proposer 10 (rule 401), and the carried action gave Cy 4 (901): Ana +30, Bo +10, Cy +4", score("Ana") - before.Ana === 30 && score("Bo") - before.Bo === 10 && score("Cy") - before.Cy === 4, J({ Ana: score("Ana") - before.Ana, Bo: score("Bo") - before.Bo, Cy: score("Cy") - before.Cy }));
  check("the day closes: done, day 4 is open", day(3).status === "done" && game().day === 4 && game().rules_day === 3, J([day(3), game()]));
  check("the outcome notices are written for the carried proposals (P2 to all three; P1 to all three) and P3 told again, with its new reason, to Cy", J(outcomes(2)) === J(["Ana", "Bo", "Cy"]) && J(outcomes(1)) === J(["Ana", "Bo", "Cy"]) && J(outcomes(3)) === J(["Ana", "Bo"]) && d1(state, `SELECT body FROM notifications WHERE id = 'not-applied-c3'`)[0]?.body.includes("tests could not be made to pass"), J([outcomes(1), outcomes(2), outcomes(3)]));
  const ages = Object.fromEntries(d1(state, RULE_AGES_SQL.replace("?", `'${gid}'`)).map((r) => [r.new_num, r.age]));
  check("a carried add's age is the night that enacted it (3), not the ballot it passed on (2): the player's conflict verdict follows the moderator's ruleAge (108.1)", ages["407"] === 3 && prop(1).day_ballot === 2, J([ages, prop(1).day_ballot]));
  const tonight = d1(state, ENACTED_TONIGHT_SQL.replace(/\?/g, (() => { const v = [`'${gid}'`, ...nightDecidedBinds(3)]; return () => v.shift(); })())).map((r) => r.number);
  check("the night's board is told what was enacted tonight: the carried ones, the action and P7 (the query is shared with the outcome notices); not P5, enacted before", J(tonight) === J([1, 2, 6, 7]), J(tonight));
  const night3 = d1(state, `SELECT kind FROM events WHERE game_id = '${gid}' AND phase = 'night' AND day = 3 AND kind IN ('points', 'action')`).length;
  check("the night's records were written once (retried tick: nothing twice)", (await cron(), d1(state, `SELECT kind FROM events WHERE game_id = '${gid}' AND phase = 'night' AND day = 3 AND kind IN ('points', 'action')`).length === night3));

  console.log("a night with only a carried proposal, and a timeout");
  const keep = await modRaw("POST", "carry", { numbers: [3], apply: true });
  check("P3 carried again: its number is free now (nothing took 406), so it keeps it", keep.status === 200 && prop(3).new_num === "406" && keep.data.items[0].renumber === null && events("proposal_carried").length === 5, J(keep.data));
  const d4 = await midnight();
  check("day 4 has no ballot at all, only the carried proposal: it still has night work (processing, a job), not closed as empty", d4.status === "processing" && (await mod("GET", "pending")).data.job?.passed.map((p) => p.number).join() === "3", J(d4));
  const late = await modRaw("POST", "carry", { numbers: [3], apply: true });
  check("a day past its lock cannot take a carry (400): the night would not see it", late.status === 400 && /not open/.test(late.data.error), J(late.data));
  dev("clock", plus(d4.deadline_at, 1));
  await cron();
  check("no claim by the deadline: P3 is not applied (the deadline reason), the day is timed_out and the game moves on", prop(3).status === "not_applied" && prop(3).not_applied_reason === DEADLINE_REASON && day(4).status === "timed_out" && game().day === 5, J([prop(3), day(4), game()]));
  check("a night that timed out still told its carried item's proposer (deadline notice, once)", d1(state, `SELECT COUNT(*) AS n FROM notifications WHERE game_id = '${gid}' AND kind = 'not_applied' AND id = 'not-applied-c3'`)[0].n === 1);

  console.log("the clock, not only the cron's flag");
  // Day 5 is open by its flag; the clock is past its end and no tick has run: a carry is refused (the midnight lock, AGENTS.md), and nothing is written.
  const d5 = day(game().day), clock0 = d1(state, "SELECT value FROM dev_controls WHERE key = 'clock'")[0].value;
  dev("clock", plus(d5.ends_at, 1));
  const afterEnd = await modRaw("POST", "carry", { numbers: [3], apply: true });
  check("past the day's end but before the tick, the day's flag still says open: a carry is refused (400) and P3 stays not_applied", d5.status === "open" && afterEnd.status === 400 && /not open/.test(afterEnd.data.error) && prop(3).status === "not_applied", J([d5, afterEnd.data]));
  check("the dry run is refused the same way", (await modRaw("GET", "carry?numbers=3")).status === 400);
  dev("clock", clock0);

  console.log("the scripts (dry run is the default)");
  const calls = [];
  const fake = async (url, opts = {}) => { calls.push(`${opts.method ?? "GET"} ${url}`); return { ok: true, status: 200, json: async () => ({ applied: false, items: [{ number: 3, ok: true, day_ballot: 2, renumber: null }] }), text: async () => "" }; };
  const dryRun = await runCarry({ slug: "cry", api: "https://x.test", token: "t", numbers: [3], apply: false, fetchFn: fake });
  check("a dry run only asks (one GET); the lines say what would happen; --apply posts once after the plan", calls.length === 1 && calls[0].startsWith("GET ") && dryRun.result === null && /^P3: would go back to passed \(ballot day 2\)/.test(describeCarry(dryRun.plan)[0])
    && (await runCarry({ slug: "cry", api: "https://x.test", token: "t", numbers: [3], apply: true, fetchFn: fake }), calls.filter((c) => c.startsWith("POST ")).length === 1), J(calls));
  const cli = spawnSync("node", ["scripts/carry-proposals.mjs", "cry", "3"], { cwd: ROOT, encoding: "utf8", env: { ...process.env, PROMPTOCRACY_MODERATOR_TOKEN_CRY: "" } });
  check("the command needs its token and a number (exit 2, nothing sent)", cli.status === 2 && /no PROMPTOCRACY_MODERATOR_TOKEN_CRY/.test(cli.stderr) && spawnSync("node", ["scripts/carry-proposals.mjs"], { cwd: ROOT, encoding: "utf8" }).status === 2);
  const env = { ...process.env, PROMPTOCRACY_API: A, PROMPTOCRACY_MODERATOR_TOKEN_CRY: TOKEN };
  const real = spawnSync("node", ["scripts/carry-proposals.mjs", "cry", "3", "P5"], { cwd: ROOT, encoding: "utf8", env });
  check("the real script against this server, default: a dry run that says P3 would go back and P5 cannot, and writes nothing (exit 0)", real.status === 0 && /P3: would go back to passed \(ballot day 2\)/.test(real.stdout) && /P5: NOT carried\. P5 is enacted/.test(real.stdout) && /dry run: nothing written/.test(real.stdout) && prop(3).status === "not_applied", real.stdout + real.stderr);
  const bad = spawnSync("node", ["scripts/carry-proposals.mjs", "cry", "3", "5", "--apply"], { cwd: ROOT, encoding: "utf8", env });
  check("--apply with one that cannot be carried sends nothing: exit 1, 'nothing carried'", bad.status === 1 && /nothing carried/.test(bad.stderr) && prop(3).status === "not_applied", bad.stdout + bad.stderr);
  const ap = spawnSync("node", ["scripts/carry-proposals.mjs", "cry", "3", "--apply"], { cwd: ROOT, encoding: "utf8", env });
  check("--apply carries it (exit 0): P3 is passed again, with its History line", ap.status === 0 && /carried: P3/.test(ap.stdout) && prop(3).status === "passed" && events("proposal_carried").length === 6, ap.stdout + ap.stderr);
  const cliN = spawnSync("node", ["scripts/moderator-notice.mjs", "cry", "A sentence."], { cwd: ROOT, encoding: "utf8" });
  check("the notice command is a dry run without --apply: it prints and sends nothing", cliN.status === 0 && /would post to cry's History: A sentence\./.test(cliN.stdout) && /dry run/.test(cliN.stdout));
} catch (e) {
  fail++; console.log("  FAIL  harness:", e?.stack || e);
  if (srv) console.log(srv.log().slice(-3000));
} finally {
  if (srv) await srv.stop();
  if (stub) await stub.stop();
}
console.log(`${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
