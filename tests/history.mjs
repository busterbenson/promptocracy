// GET /api/history (History's per-day ballots): each past day that was counted lists its proposals and commissions with the one sentence
// (src/lib/history.js), newest day first and paged; a ballot that has not been counted is not there, and no vote is ever shown. A real
// `wrangler dev` on a throwaway LOCAL D1; the rows are written straight to it. Run: node tests/history.mjs
// EVERY day that has ended is a day here, whether or not anything was on its ballot (the list used to be keyed on proposals, so a day with an empty ballot, the day whose night just ran, was missing): each day also
// carries that night's public History lines and the newsletter issue that told that night.
import { proposalSentence, readyApprovedNotice } from "../src/lib/history.js";
import { client, createGame, d1, freePort, join, migrate, newState, startPlaying, startRulesStub, startServer } from "./lib.mjs";

let pass = 0, fail = 0;
const check = (name, ok, detail = "") => { if (ok) { pass++; console.log(`  ok    ${name}`); } else { fail++; console.log(`  FAIL  ${name}${detail ? "  -> " + detail : ""}`); } };
const J = JSON.stringify;

console.log("the sentence (src/lib/history.js)");
const COUNT = "3 of 3 voted; 2 voted yes; it needed more than half of the votes cast.";
check("a passed change in the rules: what, how it came out, the count", proposalSentence({ kind: "amend", target: "402", title: "Shorter Eras", status: "enacted", why: COUNT }) === `A change to rule 402, "Shorter Eras". Passed and in the rules. ${COUNT}`);
check("a clause says clause; a failed one says Failed", proposalSentence({ kind: "amend", target: "402.1", status: "failed", why: "Nobody voted on it." }) === "A change to clause 402.1. Failed. Nobody voted on it.");
check("not applied carries the moderator's reason", proposalSentence({ kind: "repeal", target: "403", status: "not_applied", not_applied_reason: "tests failed", why: COUNT }) === `A repeal of rule 403. Passed, not applied: tests failed. ${COUNT}`);
check("a commission names its ticket, title and price, and where the ticket stands now", proposalSentence({ kind: "commission", target: "", status: "approved", why: COUNT }, { n: "W3", title: "A bog frog", price: 6, state: "Building" }) === `A commission W3 (A bog frog, 6 points). Approved. It is now Building. ${COUNT}`);
check("the Champion's change says so", /^The Champion's change: a change to rule 402\./.test(proposalSentence({ kind: "amend", target: "402", champion: 1, status: "enacted", why: "x" })));
check("a row with no stored count still says how the votes went", /^A new rule 204\. Failed\. 1 voted yes, 2 voted no, 0 did not vote\.$/.test(proposalSentence({ kind: "add", target: "200", new_num: "204", status: "failed", yes: 1, no: 2, absent: 0 })));
// 2026-11-27 (night 3: W2, W4, W6): a commission that waited as Ready and is paid at the count says it was paid, never "can pay now" (rules 801.4, 803.1).
{
  const n = readyApprovedNotice({ n: "W2", title: "Pancake the Bengal cat", price: 9 }, "Buster");
  check("the notice of a Ready commission paid at the count says it was paid, and not 'can pay now'", n === "A commission W2 (Pancake the Bengal cat, 9 points). Approved: Buster paid 9 points." && !/can pay now/.test(n), n);
  check("a one-point price is singular", /Approved: Cy paid 1 point\.$/.test(readyApprovedNotice({ n: "W5", title: "A pebble", price: 1 }, "Cy")));
}

const state = newState();
let srv = null, stub = null;
try {
  migrate(state);
  stub = await startRulesStub(await freePort(), { "/busterbenson/hy/main/RULES.md": "# Rules\n" });
  const g = await createGame(state, { slug: "hy", name: "History", max: 6, rulesBase: stub.base, repo: "busterbenson/hy" });
  srv = await startServer(state, await freePort(), ["DEV_MODE=1", `RULES_BASE_URL=${stub.base}`]);
  const Ada = await join(srv.base, "hy", g.code, { email: "ada@example.com", name: "Ada", color: "teal" });
  await join(srv.base, "hy", g.code, { email: "bo@example.com", name: "Bo", color: "cobalt" });
  const visitor = client(srv.base);
  startPlaying(state, "hy");
  const gid = d1(state, "SELECT id FROM games WHERE slug = 'hy'")[0].id;
  d1(state, `UPDATE games SET day = 5 WHERE id = '${gid}'`);
  const pid = (n) => d1(state, `SELECT id FROM players WHERE game_id = '${gid}' AND display_name = '${n}'`)[0].id;
  d1(state, `INSERT INTO tickets (id, game_id, number, player_id, title, brief, state, price, created_at, updated_at) VALUES ('t1', '${gid}', 1, '${pid("Bo")}', 'A bog frog', 'A brief.', 'Building', 6, '2026-11-20T00:00:00.000Z', '2026-11-20T00:00:00.000Z')`);
  let num = 0;
  const prop = (who, status, ballot, o = {}) => {
    const n = ++num, id = `q${n}`;
    d1(state, `INSERT INTO proposals (id, game_id, number, player_id, day_proposed, day_ballot, kind, scope, target, draft_head, drafted_by, base_sha, mark, status, created_at, confirmed_at, title, yes, no, absent, why, not_applied_reason, ticket_id)
      VALUES ('${id}', '${gid}', ${n}, '${pid(who)}', ${ballot - 1}, ${ballot}, '${o.kind || "amend"}', 'rule', '${o.target || "402"}', 'Head', 'code', 's', 'majority', '${status}', '2026-11-1${n}T00:00:00.000Z', 'x', ${o.title ? `'${o.title}'` : "NULL"},
        ${o.yes ?? "NULL"}, ${o.no ?? "NULL"}, ${o.absent ?? "NULL"}, ${o.why ? `'${o.why}'` : "NULL"}, ${o.reason ? `'${o.reason}'` : "NULL"}, ${o.ticket ? `'${o.ticket}'` : "NULL"})`);
    return id;
  };
  prop("Ada", "enacted", 2, { title: "Shorter Eras", yes: 2, no: 1, absent: 0, why: COUNT });
  prop("Bo", "failed", 2, { target: "403", kind: "repeal", yes: 0, no: 2, absent: 1, why: "2 of 3 voted; 0 voted yes; it needed more than half of the votes cast." });
  prop("Ada", "not_applied", 2, { target: "402.1", yes: 3, no: 0, absent: 0, why: COUNT, reason: "its tests failed" });
  prop("Bo", "approved", 3, { kind: "commission", target: "", yes: 2, no: 0, absent: 1, why: "2 of 3 voted; 2 voted yes; it needed more than half of the votes cast.", ticket: "t1" });
  const today = prop("Ada", "on_ballot", 5), uncounted = prop("Bo", "on_ballot", 4);
  const early = prop("Ada", "passed", 5, { yes: 2, no: 0, absent: 0, why: COUNT });   // a counted row dated today: never shown (the day is still being played)
  d1(state, `INSERT OR IGNORE INTO electors (game_id, day, player_id) VALUES ('${gid}', 1, '${pid("Bo")}')`);
  for (const q of [today, uncounted, early]) d1(state, `INSERT INTO votes (game_id, proposal_id, player_id, day, vote, cast_at, updated_at) VALUES ('${gid}', '${q}', '${pid("Bo")}', 1, 'no', '2026-11-24T00:00:00.000Z', '2026-11-24T00:00:00.000Z')`);

  console.log("the list");
  const r = await Ada.get("/hy/api/history");
  const d = r.data || {};
  check("200, newest day first, EVERY ended day: 4 (its only row is uncounted, so an empty ballot) and 1 (nothing at all) are days; 5 is today and is not", r.status === 200 && J((d.days || []).map((x) => x.day)) === "[4,3,2,1]" && d.next === null, r.text.slice(0, 300));
  check("a day with no counted ballot item is a day with no items, still carrying its night and issue fields", J((d.days || []).filter((x) => x.day === 4 || x.day === 1).map((x) => [x.day, x.items.length, x.night.length, x.issue])) === J([[4, 0, 0, null], [1, 0, 0, null]]), r.text.slice(0, 300));
  const d2 = (d.days || []).find((x) => x.day === 2)?.items || [];
  check("day 2 lists its three in P-number order with their proposer", J(d2.map((p) => [p.n, p.by.name])) === J([["P1", "Ada"], ["P2", "Bo"], ["P3", "Ada"]]), J(d2.map((p) => p.n)));
  check("the sentences carry what it was, how it came out and the count", d2[0]?.sentence === `A change to rule 402, "Shorter Eras". Passed and in the rules. ${COUNT}` && d2[1]?.sentence.startsWith("A repeal of rule 403. Failed. 2 of 3 voted;") && d2[2]?.sentence.startsWith("A change to clause 402.1. Passed, not applied: its tests failed."), J(d2.map((p) => p.sentence)));
  check("no ballot item of an uncounted ballot is in day 4, and nobody's vote is in the list", (d.days || []).find((x) => x.day === 4)?.items.length === 0 && !/"P6"/.test(r.text));
  check("the result carries the totals and whether it was applied", J(d2.map((p) => [p.result.yes, p.result.no, p.result.didnt_vote, p.result.passed, p.result.applied])) === J([[2, 1, 0, true, true], [0, 2, 1, false, null], [3, 0, 0, true, false]]), J(d2.map((p) => p.result)));
  const c = (d.days || []).find((x) => x.day === 3)?.items[0];
  check("a commission has its ticket's number, title, state and price, and the sentence says so", c && c.kind === "commission" && J(c.ticket) === J({ n: "W1", title: "A bog frog", state: "Building", price: 6 }) && /^A commission W1 \(A bog frog, 6 points\)\. Approved\. It is now Building\. /.test(c.sentence), J(c));
  check("your own rows say mine, others' do not", d2[0].mine === true && d2[1].mine === false);
  check("nothing of an uncounted ballot or of today: no P5, P6, P7, and no votes at all", !/"P[567]"/.test(r.text) && !/"votes?"|"vote"|cast_at/.test(r.text), r.text.slice(0, 300));
  check("no ids and no emails", !/@example\.com/.test(r.text) && !r.text.includes(pid("Ada")) && !r.text.includes(pid("Bo")) && !r.text.includes("q1"));

  console.log("a night's public lines, and the issue that told it");
  // a night line of day 2 (two, in the order the night wrote them: night_seq), a day line of day 2 that is not the night's, a night line of day 3; and what must stay private
  d1(state, `INSERT INTO events (game_id, kind, text, created_at, day, phase, night_seq) VALUES ('${gid}', 'note', 'NIGHT-B: the Blob wandered off.', '2026-11-22T08:00:02.000Z', 2, 'night', 2), ('${gid}', 'note', 'NIGHT-A: W1 was approved.', '2026-11-22T08:00:01.000Z', 2, 'night', 1), ('${gid}', 'note', 'DAY-LINE: Ada moved.', '2026-11-22T20:00:00.000Z', 2, 'day', NULL), ('${gid}', 'note', 'NIGHT-C: a storm over 3N 2E (rule 402).', '2026-11-23T08:00:01.000Z', 3, 'night', 1)`);
  d1(state, `INSERT INTO notifications (id, game_id, player_id, kind, body, link, created_at) VALUES ('n1', '${gid}', '${pid("Ada")}', 'card', 'Toad\nPRIVATE-CARD-WORDS', '/hy/', '2026-11-22T08:00:03.000Z')`);
  d1(state, `INSERT INTO chat_messages (game_id, player_id, agent, local_date, day, role, body, at) VALUES ('${gid}', '${pid("Ada")}', 'gremlin', '2026-11-22', 2, 'player', 'PRIVATE-CHAT-WORDS', '2026-11-22T08:00:04.000Z')`);
  d1(state, `INSERT INTO notes (game_id, author_kind, player_id, body, day, at) VALUES ('${gid}', 'player', '${pid("Bo")}', 'PRIVATE-NOTE-WORDS', 2, '2026-11-22T08:00:05.000Z')`);
  // the issue that opened day 3 tells night 2, so it sits under day 2; a failed or owed one is no issue; the one for day 5 (today's, written) tells night 4
  const nl = (day, status, text) => d1(state, `INSERT INTO newsletters (game_id, day, entry, rule, status, text, attempts, created_at, written_at) VALUES ('${gid}', ${day}, 'The Daily Gremlin', 208, '${status}', ${text ? `'${text}'` : "NULL"}, 1, '2026-11-23T08:00:00.000Z', '2026-11-23T08:00:09.000Z')`);
  nl(3, "written", "ISSUE-FOR-DAY-3 first line.\n\nSecond paragraph."); nl(4, "failed", null); nl(5, "owed", null);
  const nr = await Ada.get("/hy/api/history");
  const dn = (x) => (nr.data.days || []).find((y) => y.day === x);
  check("day 2 carries that night's public lines, oldest first by the night's own order (not the day line, not day 3's)", J(dn(2)?.night) === J(["NIGHT-A: W1 was approved.", "NIGHT-B: the Blob wandered off."]) && J(dn(3)?.night) === J(["NIGHT-C: a storm over 3N 2E (rule 402)."]) && dn(4).night.length === 0, J((nr.data.days || []).map((y) => y.night)));
  check("the issue for day 3 is under day 2 (it tells that night): its day, masthead, text, no note in a game with no notes; days with a failed or owed issue, or none, carry null",
    J(dn(2)?.issue && { day: dn(2).issue.day, title: dn(2).issue.title, text: dn(2).issue.text, note: dn(2).issue.note, comments: dn(2).issue.comments }) === J({ day: 3, title: "The Daily Gremlin", text: "ISSUE-FOR-DAY-3 first line.\n\nSecond paragraph.", note: null, comments: 0 }) && dn(3).issue === null && dn(4).issue === null && dn(1).issue === null, J((nr.data.days || []).map((y) => [y.day, y.issue && y.issue.day])));
  check("PRIVACY: a private card, a chat message and a note's words are nowhere in History, and no row id or email leaks", !/PRIVATE-(CARD|CHAT|NOTE)-WORDS/.test(nr.text) && !/@example\.com/.test(nr.text) && !/"(id|player_id|claim_id|attempts|last_error)"/.test(nr.text), nr.text.slice(0, 300));
  check("a visitor reads the same lines and the same issue", J((await visitor.get("/hy/api/history")).data.days.map((y) => [y.night.length, y.issue && y.issue.day])) === J(nr.data.days.map((y) => [y.night.length, y.issue && y.issue.day])));

  console.log("the moderator's notices");
  // an operator's notice is written in the DAY phase of the day it was posted (POST .../moderator/notice); History shows it under that day, before the night's own lines
  d1(state, `INSERT INTO events (game_id, kind, text, created_at, day, phase, night_seq) VALUES ('${gid}', 'moderator_notice', 'NOTICE-A: Chalant fixed rule 402 by hand.', '2026-11-22T20:30:00.000Z', 2, 'day', NULL), ('${gid}', 'moderator_notice', 'NOTICE-B: a replayed night said so.', '2026-11-23T08:00:09.000Z', 3, 'night', 2), ('${gid}', 'moderator_notice', 'NOTICE-TODAY: day 5 is not History yet.', '2026-11-25T09:00:00.000Z', 5, 'day', NULL)`);
  const mn = await Ada.get("/hy/api/history");
  const dm = (x) => (mn.data.days || []).find((y) => y.day === x);
  check("a notice posted during day 2 is in day 2's History entry, before that night's lines; the plain day line is still not", J(dm(2)?.night) === J(["NOTICE-A: Chalant fixed rule 402 by hand.", "NIGHT-A: W1 was approved.", "NIGHT-B: the Blob wandered off."]), J(dm(2)?.night));
  check("a notice written in the night phase keeps its place among day 3's night lines; today's notice is not in History", J(dm(3)?.night) === J(["NIGHT-C: a storm over 3N 2E (rule 402).", "NOTICE-B: a replayed night said so."]) && !/NOTICE-TODAY/.test(mn.text), J(dm(3)?.night));
  check("the same notices for a visitor, and still nothing private", J((await visitor.get("/hy/api/history")).data.days.map((y) => y.night)) === J(mn.data.days.map((y) => y.night)) && !/PRIVATE-(CARD|CHAT|NOTE)-WORDS/.test(mn.text));

console.log("paging, visitors, read-only");
  const p1 = await Ada.get("/hy/api/history?days=1");
  check("days=1 gives the newest day and where to go on", J(p1.data.days.map((x) => x.day)) === "[4]" && p1.data.next === 4);
  const p2 = await Ada.get("/hy/api/history?before=3");
  check("before=3 gives the next older days and no more", J(p2.data.days.map((x) => x.day)) === "[2,1]" && p2.data.next === null);
  const p3 = await Ada.get("/hy/api/history?before=4&days=2");
  check("days=2 before=4 gives 3 and 2, and 2 is where to go on (1 is the day before)", J(p3.data.days.map((x) => x.day)) === "[3,2]" && p3.data.next === 2);
  check("before past today never reaches today's day", J((await Ada.get("/hy/api/history?before=99")).data.days.map((x) => x.day)) === "[4,3,2,1]");
  const v = await visitor.get("/hy/api/history");
  check("a visitor sees the same list, none of it theirs", v.status === 200 && v.data.days.length === 4 && v.data.days.every((x) => x.items.every((p) => p.mine === false)));
  check("it is read-only: a POST is not a route", (await Ada.post("/hy/api/history", {})).status === 404);
  // The night is still processing (Codex P2 on #125, issue #126): games.day still names the ballot day, but its count has run, so its
  // counted rows are History's too (a notification's target resolves). An open day's counted-looking row stays hidden.
  d1(state, `INSERT INTO days (game_id, n, starts_at, ends_at, status) VALUES ('${gid}', 5, '2026-11-24T00:00:00.000Z', '2026-11-25T00:00:00.000Z', 'open')`);
  check("day 5 open: it is not an ended day, and its counted-looking row is hidden", J((await Ada.get("/hy/api/history")).data.days.map((x) => x.day)) === "[4,3,2,1]");
  for (const st of ["locked", "processing", "deploying"]) {
    d1(state, `UPDATE days SET status = '${st}' WHERE game_id = '${gid}' AND n = 5`);
    const night = await Ada.get("/hy/api/history");
    check(`day 5 ${st} (the night is running): its counted proposals are listed, the uncounted ones are not`, J(night.data.days.map((x) => x.day)) === "[5,4,3,2,1]" && night.data.days[0].items.map((p) => p.n).join() === "P7" && !/"P[56]"/.test(night.text), night.text.slice(0, 200));
  }
  d1(state, `UPDATE days SET status = 'open' WHERE game_id = '${gid}' AND n = 5`);
  // a game that ended on night 5 doesn't open day 6, so day 5 (counted) is the last day and must show (the early P7 is counted, the
  // still-on-ballot P5 is not)
  d1(state, `UPDATE games SET status = 'over' WHERE id = '${gid}'`);
  const over = await visitor.get("/hy/api/history");
  check("a game that has ended shows its last counted day too", J(over.data.days.map((x) => x.day)) === "[5,4,3,2,1]" && over.data.days[0].items.map((p) => p.n).join() === "P7" && !/"P5"/.test(over.text), over.text.slice(0, 200));
} finally {
  if (srv) await srv.stop();
  if (stub) await stub.stop();
}
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
