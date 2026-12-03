// A passed proposal the night did not apply and an operator landed afterwards (Buster, 2026-12-03: "whenever follow-ups happen on a night, let's make sure the items in the
// history tab reflect the most accurate state of how things turned out"): night 9's P51 and P54 read "not applied ... propose it again" after the operator committed them
// as rule 111 and rule 618. The moderator route `landed` moves one from not_applied to enacted, History says how it turned out, and the helper script is a dry run by
// default. A real `wrangler dev` on a throwaway LOCAL D1 (rows written straight to it; nothing here reaches production). Run: node tests/landed.mjs
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { ROOT, client, createGame, d1, freePort, join, migrate, newState, startPlaying, startRulesStub, startServer } from "./lib.mjs";
import { outcomeNotice, outcomeSentence, plainReason, proposalSentence } from "../src/lib/history.js";
import { landedLine, landedProblem, mayLandIn } from "../src/lib/landed.js";
import { describe as describeLanded, run as runLanded } from "../scripts/landed-proposal.mjs";

let pass = 0, fail = 0;
const check = (name, ok, detail = "") => { if (ok) { pass++; console.log(`  ok    ${name}`); } else { fail++; console.log(`  FAIL  ${name}${detail ? "  -> " + detail : ""}`); } };
const J = JSON.stringify;
const SUGG = "Try splitting it into smaller proposals or simplifying it, and propose it again.";
const REASON = `it conflicts with rule 106, which prevails over it (108.4). ${SUGG}`;
const COUNT = "3 of 5 voted; 3 voted yes; it needed more than half of the votes cast.";
const LANDED = { proposal: 51, rule: "111", tag: "day-9.1", note: "a creature may rest once a day" };

console.log("the sentence (src/lib/history.js, src/lib/landed.js), pure");
check("plainReason takes the generic suggestion off, and any other sentence that says to propose again", plainReason(REASON) === "it conflicts with rule 106, which prevails over it (108.4)"
  && plainReason("the engine lacks the power. You can propose this clause again once the engine has that power.") === "the engine lacks the power" && plainReason(null) === "", plainReason(REASON));
const row = { kind: "add", target: "100", new_num: "111", status: "enacted", not_applied_reason: REASON, why: COUNT, landed: LANDED };
check("a landed new rule: what, that it was not applied the night it passed (old reason kept), where and how it landed, then the count, and never 'propose it again'",
  proposalSentence(row) === `A new rule 111. Passed; not applied the night it passed (it conflicts with rule 106, which prevails over it (108.4)); landed as rule 111 on day-9.1, interpreted: a creature may rest once a day. ${COUNT}`
  && !/propose it again|splitting/i.test(proposalSentence(row)), proposalSentence(row));
check("a landed change says 'in rule' (it did not add the rule), and one with no stored reason says only that it was not applied then", /Passed; not applied the night it passed; landed in rule 402 on day-9.2, interpreted: x\./.test(proposalSentence({ kind: "amend", target: "402", status: "enacted", why: "w", landed: { rule: "402", tag: "day-9.2", note: "x." } })));
check("an enacted proposal with no landing says what it always did", outcomeSentence({ status: "enacted" }) === "Passed and in the rules" && outcomeSentence({ status: "not_applied", not_applied_reason: "r" }) === "Passed, not applied: r");
check("the bell's notice says the same", outcomeNotice({ number: 51, name: "Ada", ...row }) === `P51 by Ada. A new rule 111. Passed; not applied the night it passed (it conflicts with rule 106, which prevails over it (108.4)); landed as rule 111 on day-9.1, interpreted: a creature may rest once a day.`, outcomeNotice({ number: 51, name: "Ada", ...row }));
check("the History line for the follow-up", landedLine({ number: 51, ballotDay: 9, rule: "111", tag: "day-9.1", note: "a creature may rest once a day.", kind: "add" }) === "P51 passed on day 9 but was not applied that night. It landed as rule 111 on day-9.1 after the night, interpreted: a creature may rest once a day.");
check("the landing's own fields: a rule number, a tag and a note", landedProblem({ rule: "111", tag: "day-9.1", note: "x" }) === null && /whole rule number/.test(landedProblem({ rule: "111.2", tag: "t", note: "x" })) && /tag/.test(landedProblem({ rule: "111", tag: "a b", note: "x" })) && /note/.test(landedProblem({ rule: "111", tag: "t", note: "  " })) && /at most 400/.test(landedProblem({ rule: "111", tag: "t", note: "x".repeat(401) })));

const book = { byNum: { 402: { title: "Eras" }, 403: { title: "[Moved to 410]" } } };
check("a change to an existing rule lands in that rule, or where it was moved to (the old number holds a '[Moved to 410]' stub)", J(mayLandIn(book, "402.1")) === '["402"]' && J(mayLandIn(book, "403")) === '["403","410"]' && J(mayLandIn(book, "999")) === '["999"]');

const state = newState();
const TOKEN = "landed-token-0123456789abcdefgh";
let srv = null, stub = null;
try {
  console.log("a throwaway local store (the guard: nothing here can reach production)");
  check("the state dir is a temp dir this run made, and the server below is on localhost", state.startsWith(tmpdir()) || state.startsWith("/tmp") || state.startsWith("/private"), state);
  migrate(state);
  stub = await startRulesStub(await freePort(), { "/busterbenson/ld/main/RULES.md": "# Rules\n" });
  const g = await createGame(state, { slug: "ld", name: "Landed", max: 6, rulesBase: stub.base, repo: "busterbenson/ld" });
  srv = await startServer(state, await freePort(), ["DEV_MODE=1", `RULES_BASE_URL=${stub.base}`]);
  const A = srv.base;
  check("the server is local", /^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(A), A);
  const Ada = await join(A, "ld", g.code, { email: "ada@example.com", name: "Ada", color: "teal" });
  await join(A, "ld", g.code, { email: "bo@example.com", name: "Bo", color: "cobalt" });
  startPlaying(state, "ld");
  const gid = d1(state, "SELECT id FROM games WHERE slug = 'ld'")[0].id;
  d1(state, `UPDATE games SET day = 10, moderator_token_hash = '${createHash("sha256").update(TOKEN).digest("hex")}' WHERE id = '${gid}'`);
  const pid = (n) => d1(state, `SELECT id FROM players WHERE game_id = '${gid}' AND display_name = '${n}'`)[0].id;
  const INS = (n, who, kind, target, newNum, status, reason) => d1(state, `INSERT INTO proposals (id, game_id, number, player_id, day_proposed, day_ballot, kind, scope, target, new_num, draft_head, drafted_by, base_sha, mark, status, created_at, confirmed_at, title, yes, no, absent, why, not_applied_reason, decided_at, fixes)
    VALUES ('l${n}', '${gid}', ${n}, '${pid(who)}', 8, 9, '${kind}', '${kind === "add" ? "block" : "rule"}', '${target}', ${newNum ? `'${newNum}'` : "NULL"}, 'Head', 'code', 's', 'majority', '${status}', '2026-12-01T00:00:00.000Z', 'x', 'T${n}', 3, 0, 2, '${COUNT}', ${reason ? `'${reason.replace(/'/g, "''")}'` : "NULL"}, '2026-12-02T09:00:00.000Z', ${status === "not_applied" ? `'["Split it."]'` : "NULL"})`);
  INS(51, "Ada", "add", "400", "108", "not_applied", REASON);
  INS(54, "Bo", "add", "400", "109", "not_applied", REASON);
  INS(55, "Ada", "amend", "402.1", null, "not_applied", "its tests failed");
  INS(56, "Bo", "amend", "402.1", null, "passed");
  INS(57, "Ada", "amend", "402.1", null, "failed");
  INS(58, "Bo", "amend", "402.1", null, "enacted");
  INS(59, "Ada", "commission", "", null, "approved");
  INS(60, "Ada", "add", "400", "110", "not_applied", REASON);
  INS(61, "Bo", "add", "400", "112", "not_applied", REASON);
  const prop = (n) => d1(state, `SELECT number, status, new_num, rev, decided_at, commit_sha, apply_seq, not_applied_reason FROM proposals WHERE game_id = '${gid}' AND number = ${n}`)[0];
  const score = (n) => d1(state, `SELECT score FROM players WHERE game_id = '${gid}' AND display_name = '${n}'`)[0].score;
  const pointsEv = (num) => d1(state, `SELECT text, player_id FROM events WHERE game_id = '${gid}' AND kind = 'points' AND json_extract(args, '$.proposal') = ${num}`);
  const events = () => d1(state, `SELECT kind, text, day, phase, player_id, template, args FROM events WHERE game_id = '${gid}' AND kind = 'proposal_landed' ORDER BY id`);
  const bells = () => d1(state, `SELECT id, kind, body, player_id FROM notifications WHERE game_id = '${gid}' AND id LIKE 'landed-%' ORDER BY id`);
  const mod = async (method, path, body, token = TOKEN) => {
    const r = await fetch(`${A}/ld/api/moderator/${path}`, { method, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body ? { "content-type": "application/json" } : {}) }, body: body ? J(body) : undefined, signal: AbortSignal.timeout(20000) });
    return { status: r.status, data: await r.json().catch(() => null) };
  };
  const body = (o = {}) => ({ numbers: [51], rule: "404", tag: "day-9.1", note: "a creature may rest once a day.", ...o });

  console.log("who may call it, and the dry run (the default)");
  check("no token and a wrong token are 401", (await mod("POST", "landed", body(), null)).status === 401 && (await mod("POST", "landed", body(), "wrong-token-0123456789abcdef")).status === 401);
  const dry = await mod("POST", "landed", body());
  check("without apply it is a dry run: 200, applied false, what it would do, nothing written", dry.status === 200 && dry.data.applied === false && dry.data.items[0].ok === true && dry.data.items[0].number === 51 && dry.data.items[0].rule === "404" && prop(51).status === "not_applied" && events().length === 0 && bells().length === 0, J(dry.data));
  const bad = [
    [{ numbers: [] }, /1 to 10/], [{ rule: "111.2" }, /whole rule number/], [{ tag: "" }, /tag/], [{ note: "" }, /note/], [{ rule: undefined }, /rule/],
  ];
  for (const [o, re] of bad) { const r = await mod("POST", "landed", body({ ...o, apply: true })); check(`a bad field is a 400 and nothing is written (${J(o).slice(0, 30)})`, r.status === 400 && re.test(r.data.error) && prop(51).status === "not_applied" && events().length === 0, J(r.data)); }

  console.log("what it refuses: only a not_applied proposal, only a rule that is in the live rules");
  for (const [n, st] of [[56, "passed"], [57, "failed"], [58, "enacted"], [59, "approved"]]) {
    const r = await mod("POST", "landed", body({ numbers: [n], apply: true }));
    check(`P${n} is ${st}: refused (409), nothing written`, r.status === 409 && r.data.items[0].ok === false && new RegExp(`is ${st}`).test(r.data.problems[0]) && prop(n).status === st && events().length === 0, J(r.data));
  }
  const none = await mod("POST", "landed", body({ numbers: [999], apply: true }));
  check("a proposal that does not exist is refused", none.status === 409 && /does not exist/.test(none.data.problems[0]), J(none.data));
  const unknown = await mod("POST", "landed", body({ rule: "999", apply: true }));
  check("a rule number that is not in the live rules is refused (409), nothing written", unknown.status === 409 && /rule 999 is not in the game's rules/.test(unknown.data.problems[0]) && prop(51).status === "not_applied" && events().length === 0, J(unknown.data));
  const wrongRule = await mod("POST", "landed", body({ numbers: [55], rule: "404", apply: true }));
  check("a change to an existing rule can only land in that rule (P55 changed clause 402.1, not rule 404): refused, nothing written", wrongRule.status === 409 && /changed clause 402\.1, so it landed in rule 402, not rule 404/.test(wrongRule.data.problems[0]) && prop(55).status === "not_applied" && events().length === 0, J(wrongRule.data));
  const rightRule = await mod("POST", "landed", body({ numbers: [55], rule: "402" }));
  check("the same change lands fine in the rule it changed (dry run: ok, nothing written)", rightRule.status === 200 && rightRule.data.items[0].ok === true && prop(55).status === "not_applied", J(rightRule.data));
  check("a plain multi-sentence reason keeps its sentences; only the advice goes", plainReason("it hit rule 3. Rule 4 prevails. " + SUGG) === "it hit rule 3. Rule 4 prevails");
  const mixed = await mod("POST", "landed", body({ numbers: [51, 56], apply: true }));
  check("all or none: one that cannot land refuses the whole call", mixed.status === 409 && prop(51).status === "not_applied" && events().length === 0, J(mixed.data));
  const dryBad = await mod("POST", "landed", body({ numbers: [56] }));
  check("the dry run says the same without failing: 200, the line marked not ok", dryBad.status === 200 && dryBad.data.items[0].ok === false, J(dryBad.data));

  console.log("apply");
  const before55 = prop(55);
  const done = await mod("POST", "landed", body({ apply: true }));
  const p51 = prop(51);
  check("landing pays the author the night's reward (rule 401, 10 points) once, with the night's own points line, and the other player nothing",
    score("Ada") === 10 && score("Bo") === 0 && pointsEv(51).length === 1 && pointsEv(51)[0].text === "+10: P51 was applied" && pointsEv(51)[0].player_id === pid("Ada"), J([score("Ada"), score("Bo"), pointsEv(51)]));
  check("200, applied: P51 is enacted as rule 404, its old reason, decided_at and number in the night are all kept", done.status === 200 && done.data.applied === true && p51.status === "enacted" && p51.new_num === "404" && p51.rev >= 1 && p51.not_applied_reason === REASON && p51.decided_at === "2026-12-02T09:00:00.000Z", J([done.data, p51]));
  check("the others are untouched", prop(54).status === "not_applied" && prop(54).new_num === "109" && J(prop(55)) === J(before55));
  const ev = events();
  check("one History line, in the day, by the proposer, with where it landed as the event's args", ev.length === 1 && ev[0].day === 10 && ev[0].phase === "day" && ev[0].player_id === pid("Ada") && ev[0].template === "proposal_landed"
    && ev[0].text === "P51 passed on day 9 but was not applied that night. It landed as rule 404 on day-9.1 after the night, interpreted: a creature may rest once a day." && J(JSON.parse(ev[0].args)) === J({ proposal: 51, rule: "404", tag: "day-9.1", note: "a creature may rest once a day" }), J(ev));
  check("every player is told how it ended (both players, one bell each, the new words)", bells().length === 2 && bells().every((b) => b.kind === "proposal_outcome" && /^P51 by Ada\. A new rule 404, "T51"\. Passed; not applied the night it passed .*; landed as rule 404 on day-9.1, interpreted: a creature may rest once a day\.$/.test(b.body) && !/propose it again/i.test(b.body)), J(bells()));

  console.log("idempotent");
  const again = await mod("POST", "landed", body({ apply: true }));
  check("the same call again is 200 and writes nothing (still one line, two bells)", again.status === 200 && again.data.applied === true && again.data.items[0].already === true && events().length === 1 && bells().length === 2 && prop(51).status === "enacted", J(again.data));
  check("re-applying pays nothing more (score 10, one points line)", score("Ada") === 10 && pointsEv(51).length === 1, J([score("Ada"), pointsEv(51)]));
  const other = await mod("POST", "landed", body({ rule: "402", apply: true }));
  check("a different rule for the same proposal is refused (409): it already landed as 404", other.status === 409 && /already landed as rule 404/.test(other.data.problems[0]) && prop(51).new_num === "404" && events().length === 1, J(other.data));

  console.log("what players see");
  const h = await Ada.get("/ld/api/history");
  const it = h.data.days.flatMap((d) => d.items).find((x) => x.n === "P51");
  check("History: enacted, applied true, passed true, with the whole sentence", it && it.status === "enacted" && it.result.applied === true && it.result.passed === true && it.new_num === "404"
    && it.sentence === `A new rule 404, "T51". Passed; not applied the night it passed (it conflicts with rule 106, which prevails over it (108.4)); landed as rule 404 on day-9.1, interpreted: a creature may rest once a day. ${COUNT}`, J(it));
  check("the old refusal stays visible as history, and 'propose it again' shows nowhere in it", /it conflicts with rule 106/.test(it.outcome) && !/propose it again|splitting/i.test(J(it)), J(it));
  const still = h.data.days.flatMap((d) => d.items).find((x) => x.n === "P54");
  check("a proposal that was not landed still reads as not applied, with its advice", still.status === "not_applied" && still.result.applied === false && /propose it again/.test(still.sentence), J(still));
  const pr = await Ada.get("/ld/api/proposals");
  const mine = pr.data.proposals.find((x) => x.n === "P51");
  check("the proposals API says it was applied, and no longer lists fixes for it", mine.status === "enacted" && mine.result.applied === true && mine.result.fixes.length === 0, J(mine.result));

  console.log("the helper script: a dry run by default");
  const calls = [];
  const fake = async (url, opts = {}) => { calls.push(`${opts.method ?? "GET"} ${url} ${opts.body ?? ""}`); return { ok: true, status: 200, json: async () => ({ applied: false, items: [{ number: 54, ok: true, rule: "618", tag: "day-9.2", kind: "add", already: false }] }), text: async () => "" }; };
  const dr = await runLanded({ slug: "ld", api: "https://x.test", token: "t", numbers: [54], rule: "618", tag: "day-9.2", note: "n", apply: false, fetchFn: fake });
  check("a dry run posts once, without apply, and prints what would change", calls.length === 1 && !/"apply":true/.test(calls[0]) && dr.result === null && /^P54: would land as rule 618 on day-9\.2/.test(describeLanded(dr.plan)[0]), J(calls));
  await runLanded({ slug: "ld", api: "https://x.test", token: "t", numbers: [54], rule: "618", tag: "day-9.2", note: "n", apply: true, fetchFn: fake });
  check("--apply posts the plan first and then the write (apply: true)", calls.length === 3 && /"apply":true/.test(calls[2]), J(calls));
  const env = { ...process.env, PROMPTOCRACY_API: A, PROMPTOCRACY_MODERATOR_TOKEN_LD: TOKEN };
  const args = ["scripts/landed-proposal.mjs", "--slug", "ld", "--number", "54", "--rule", "404", "--tag", "day-9.2", "--note", "A creature that bites twice is interpreted as one bite."];
  const cliNo = spawnSync("node", ["scripts/landed-proposal.mjs", "--slug", "ld"], { cwd: ROOT, encoding: "utf8", env });
  check("the command needs its flags (exit 2, nothing sent)", cliNo.status === 2 && /usage/.test(cliNo.stderr));
  const cliTok = spawnSync("node", args, { cwd: ROOT, encoding: "utf8", env: { ...env, PROMPTOCRACY_MODERATOR_TOKEN_LD: "" } });
  check("and its token (exit 2)", cliTok.status === 2 && /no PROMPTOCRACY_MODERATOR_TOKEN_LD/.test(cliTok.stderr));
  const cliDry = spawnSync("node", args, { cwd: ROOT, encoding: "utf8", env });
  check("the real command against this server, by default: a dry run (exit 0) that says what would happen and writes nothing", cliDry.status === 0 && /P54: would land as rule 404 on day-9\.2/.test(cliDry.stdout) && /dry run: nothing written/.test(cliDry.stdout) && prop(54).status === "not_applied" && events().length === 1, cliDry.stdout + cliDry.stderr);
  const cliApply = spawnSync("node", [...args, "--apply"], { cwd: ROOT, encoding: "utf8", env });
  check("--apply writes it (exit 0): P54 is enacted with its own History line", cliApply.status === 0 && /landed: P54/.test(cliApply.stdout) && prop(54).status === "enacted" && prop(54).new_num === "404" && events().length === 2, cliApply.stdout + cliApply.stderr);
  const cliRefused = spawnSync("node", [...args, "--apply"], { cwd: ROOT, encoding: "utf8", env });
  check("the same --apply again is a no-op that says so (exit 0), nothing more written", cliRefused.status === 0 && events().length === 2 && bells().length === 4, cliRefused.stdout + cliRefused.stderr);
  check("--apply of P54 paid Bo once (10), and the repeat paid nothing", score("Bo") === 10 && pointsEv(54).length === 1, J([score("Bo"), pointsEv(54)]));
  console.log("two at once: all or none, and the Era check (rule 402) runs after the points");
  d1(state, `INSERT OR IGNORE INTO eras (game_id, n, started_day) VALUES ('${gid}', 1, 1)`);
  d1(state, `UPDATE players SET score = 95 WHERE game_id = '${gid}' AND display_name = 'Ada'`);   // 95 + 10 reaches eras.points_to_win (100)
  const two = await mod("POST", "landed", body({ numbers: [60, 61], rule: "403", apply: true }));
  check("a batch of two lands both (each guarded by the other not having moved), one line and one bell per player each", two.status === 200 && prop(60).status === "enacted" && prop(61).status === "enacted" && events().length === 4 && bells().length === 8, J([two.data, events().length, bells().length]));
  const eraRows = d1(state, `SELECT n, ended_day, champion_id, final_scores FROM eras WHERE game_id = '${gid}' ORDER BY n`);
  check("the landing's points ended the Era: Ada (95 + 10) is Champion, the final scores kept, everyone back to 0, the next Era open, one era_ended line",
    eraRows.length === 2 && eraRows[0].ended_day === 10 && eraRows[0].champion_id === pid("Ada") && JSON.parse(eraRows[0].final_scores)[pid("Ada")] === 105 && eraRows[1].n === 2
    && score("Ada") === 0 && score("Bo") === 0 && d1(state, `SELECT 1 FROM events WHERE game_id = '${gid}' AND kind = 'era_ended'`).length === 1, J(eraRows));
  const twoAgain = await mod("POST", "landed", body({ numbers: [60, 61], rule: "403", apply: true }));
  check("re-applying that batch changes nothing: no second Era end, no second points", twoAgain.status === 200 && d1(state, `SELECT n FROM eras WHERE game_id = '${gid}'`).length === 2 && pointsEv(60).length === 1 && pointsEv(61).length === 1 && score("Ada") === 0, J([twoAgain.data, pointsEv(60), pointsEv(61)]));
} catch (e) {
  fail++; console.log("  FAIL  harness:", e?.stack || e);
  if (srv) console.log(srv.log().slice(-3000));
} finally {
  if (srv) await srv.stop();
  if (stub) await stub.stop();
}
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
