// The night loops until every point is in and every payable commission is built (Buster, 2026-12-06 16:49: "make the era end only at the end of all the night's
// actions ... how can we make all points land and pay on the night if possible? Make it work even if it requires multiple loops of building"; rules 401, 402.2,
// 402.3, 803.2). The night: the count, the moderator's first round (rule changes, points), the board ONCE (its points, 401.2-like), the payments, a round of
// builds (claim day-N.K, deploy), the payments again ... until a pass pays nothing new or less than SECOND_ROUND_MIN is left before 3:00 am; the Era is decided
// once, as the night closes, on the final scores.
// Run: node tests/night-loop.mjs. Real `wrangler dev`, LOCAL D1 only, with the fixture game `paynight` (the starter rules plus 508 Windfall: each night the first
// living player, Ana, gets 5 points). The clock and the deployed sha are dev_controls rows; the moderator's HTTP calls are made here.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { client, createGame, d1, join, migrate, newState, freePort, startPlaying, startRulesStub, startServer } from "./lib.mjs";

let pass = 0, fail = 0;
const check = (name, ok, detail = "") => { if (ok) { pass++; console.log(`  ok    ${name}`); } else { fail++; console.log(`  FAIL  ${name}${detail ? "  -> " + detail : ""}`); } };
const J = JSON.stringify;
const ROOT = new URL("..", import.meta.url).pathname;

// The night's points as the Era check reads them (rule 402.3: decided on the final scores): each player's points made non-decreasing in the order given, so a
// player who passes the winning score and loses points later that night is judged on what they end with (Codex P2 on #248).
const E = await import("../src/engine/era-close.js").catch(() => null);
console.log("the night's points, read for the Era on the final scores (rule 402.3)");
{
  const f = E?.finalGiven;
  const r1 = f?.({ a: 85 }, [{ player: "a", delta: 10 }, { player: "a", delta: -20 }]);
  check("95, +10 then -20: no points left to cross with, she starts from her final 85", !!r1 && J(r1) === J({ before: { a: 85 }, given: [] }), J(r1));
  const r2 = f?.({ a: 105 }, [{ player: "a", delta: -20 }, { player: "a", delta: 30 }]);
  check("95, -20 then +30: she starts at 75 and gets 30, ending at her final 105", !!r2 && J(r2) === J({ before: { a: 75 }, given: [{ player: "a", delta: 30 }] }), J(r2));
  const r3 = f?.({ a: 105, b: 101 }, [{ player: "b", delta: 6 }, { player: "a", delta: 20 }, { player: "a", delta: -5 }, { player: "b", delta: 5 }]);
  check("two players, order kept: b +6, a +15 (her +20 less the -5), b +5; each starts from final less what is left", !!r3 && J(r3) === J({ before: { a: 90, b: 90 }, given: [{ player: "b", delta: 6 }, { player: "a", delta: 15 }, { player: "b", delta: 5 }] }), J(r3));
}

const SRV_PORT = await freePort();
const SITE = `http://localhost:${SRV_PORT}`;
const TOKEN = "nightloop-token-0123456789abcdefghij";
const SHA = (c) => c.repeat(40);
let srv = null, stub = null;
const state = newState();
try {
  migrate(state);
  stub = await startRulesStub(await freePort(), { "/busterbenson/paynight/main/RULES.md": readFileSync(ROOT + "tests/fixtures/games/paynight/RULES.md", "utf8") });
  const g = await createGame(state, { slug: "paynight", name: "Pay Night", max: 6, rulesBase: stub.base, repo: "busterbenson/paynight" });
  d1(state, "CREATE TABLE IF NOT EXISTS dev_controls (key TEXT PRIMARY KEY, value TEXT)");
  const dev = (k, v) => d1(state, `INSERT INTO dev_controls (key, value) VALUES ('${k}', '${v}') ON CONFLICT (key) DO UPDATE SET value = excluded.value`);
  dev("clock", "2026-11-10T19:00:00.000Z");
  srv = await startServer(state, SRV_PORT, ["DEV_MODE=1", `SITE_URL=${SITE}`, `RULES_BASE_URL=${stub.base}`, "RNG_SEED=7"]);
  const A = srv.base;
  const names = ["Ana", "Bo", "Cy"];
  const gid = d1(state, "SELECT id FROM games WHERE slug = 'paynight'")[0].id;
  for (let i = 0; i < 3; i++) await join(A, "paynight", g.code, { email: `${names[i].toLowerCase()}@example.com`, name: names[i], color: ["teal", "cobalt", "jade"][i] });
  const id = Object.fromEntries(names.map((n) => [n, d1(state, `SELECT id FROM players WHERE game_id = '${gid}' AND display_name = '${n}'`)[0].id]));
  d1(state, `UPDATE games SET moderator_token_hash = '${createHash("sha256").update(TOKEN).digest("hex")}' WHERE id = '${gid}'`);
  const cron = async () => { const u = `${A}/__scheduled?cron=*/5+*+*+*+*`; const r = await fetch(u, { signal: AbortSignal.timeout(30000) }).catch(() => fetch(u, { signal: AbortSignal.timeout(30000) })); await r.text(); return r.status; };
  const plus = (iso, min) => new Date(Date.parse(iso) + min * 60_000).toISOString();
  const day = (n) => d1(state, `SELECT * FROM days WHERE game_id = '${gid}' AND n = ${n}`)[0];
  const game = () => d1(state, `SELECT status, day, phase, rules_day FROM games WHERE id = '${gid}'`)[0];
  const tk = (n) => d1(state, `SELECT * FROM tickets WHERE game_id = '${gid}' AND number = ${n}`)[0];
  const score = (n) => d1(state, `SELECT score FROM players WHERE id = '${id[n]}'`)[0].score;
  const scores = (...who) => who.map(score);
  const windfalls = (n) => d1(state, `SELECT COUNT(*) AS c FROM events WHERE game_id = '${gid}' AND day = ${n} AND kind = 'points' AND text LIKE '%windfall%'`)[0].c;
  const eras = () => d1(state, `SELECT n, started_day, ended_day, champion_id, final_scores FROM eras WHERE game_id = '${gid}' ORDER BY n`);
  const midnight = async () => { const d = day(game().day); dev("clock", plus(d.ends_at, 1)); await cron(); return day(d.n); };
  const mod = (method, path, body) => fetch(`${A}/paynight/api/moderator/${path}`, { method, headers: { authorization: `Bearer ${TOKEN}`, ...(body ? { "content-type": "application/json" } : {}) }, body: body ? J(body) : undefined, signal: AbortSignal.timeout(20000) }).then(async (r) => ({ status: r.status, data: await r.json().catch(() => null) }));
  const seed = (number, who, st, o = {}) => {
    const c = { title: `Ticket ${number}`, brief: "A brief.", makes: J([{ kind: "entry", name: `Thing ${number}`, catalogKind: "tile" }]), estimate: 1, price: o.price ?? 0, drafted: 1,
      created_at: "2026-11-01T00:00:00.000Z", updated_at: "2026-11-01T00:00:00.000Z", proposed_at: "2026-11-01T00:00:00.000Z", decided_at: o.decided ?? "2026-11-02T00:00:00.000Z" };
    const cols = Object.keys(c), v = (x) => (typeof x === "number" ? String(x) : `'${String(x).replace(/'/g, "''")}'`);
    d1(state, `INSERT INTO tickets (id, game_id, number, player_id, state, ${cols.join(", ")}) VALUES ('pn-t${number}', '${gid}', ${number}, '${id[who]}', '${st}', ${cols.map((k) => v(c[k])).join(", ")})`);
  };
  const ruleChange = (pid, num, who, n) => {
    d1(state, `INSERT INTO proposals (id, game_id, number, player_id, day_proposed, day_ballot, kind, scope, target, words, title, draft_head, before_text, after_text, drafted_by, base_sha, mark, status, needed, electorate, created_at, confirmed_at)
      VALUES ('${pid}', '${gid}', ${num}, '${id[who]}', ${n - 1}, ${n}, 'amend', 'rule', '401', 'w', 'Change 401', 'Change 401', 'b', 'a', 'model', 's', 'majority', 'on_ballot', 2, 3, 'x', 'x')`);
    d1(state, names.map((x) => `INSERT INTO votes (game_id, proposal_id, player_id, day, vote, cast_at, updated_at) VALUES ('${gid}', '${pid}', '${id[x]}', ${n}, 'yes', 'x', 'x')`).join("; "));
  };
  const zero = () => d1(state, `UPDATE players SET score = 0 WHERE game_id = '${gid}'`);

  startPlaying(state, "paynight");
  d1(state, `INSERT OR IGNORE INTO eras (game_id, n, started_day) VALUES ('${gid}', 1, 1)`);
  d1(state, `UPDATE days SET ends_at = '${plus("2026-11-10T19:00:00.000Z", 30)}' WHERE game_id = '${gid}' AND n = 1`);
  await client(A).get("/paynight/api/day");
  await midnight();
  check("(day 1 ends with no ballot; day 2 is open)", game().day === 2 && day(1).status === "done", J([game(), day(1)]));

  console.log("the board's points pay the same night (Charlie's +5, Rickshaw 401.2; rule 803.2)");
  {
    // Ana has 0 and a Ready W1 for 5; nothing is on the ballot. Her only income tonight is the windfall (508.1, +5) on the night's board.
    const n = game().day;
    zero();
    seed(1, "Ana", "Ready", { price: 5 });
    seed(2, "Bo", "Ready", { price: 50 });   // never payable tonight: the loop must still end
    await midnight();
    check("the board ran once, before the payments: Ana's +5 is in and pays W1 (5): she has 0, W1 is Building, its first night tonight", windfalls(n) === 1 && !!day(n).board_at && score("Ana") === 0 && tk(1).state === "Building" && tk(1).paid === 5 && tk(1).build_start_day === n,
      J([windfalls(n), day(n).board_at, score("Ana"), tk(1)]));
    check("the night goes to the moderator for that build (processing, still locked); W2 (50) waits Ready", day(n).status === "processing" && game().phase === "locked" && tk(2).state === "Ready" && tk(2).paid_at === null, J([day(n), tk(2)]));
    const p = (await mod("GET", "pending")).data.job;
    check("pending lists W1, no rule changes", J(p?.passed) === "[]" && J(p?.builds?.map((b) => b.ticket)) === J(["W1"]), J(p));
    const c = await mod("POST", `days/${n}/claim`, { sha: SHA("a"), outcomes: [], tag: `day-${n}`, builds: [{ ticket: "W1", outcome: "built", commit: SHA("a") }] });
    dev("bundle_sha:paynight", SHA("a"));
    await cron();
    check("live: W1 is Done the night the board's points paid it; the payments pay nothing new, so the night ends (no other round)", c.status === 200 && tk(1).state === "Done" && day(n).status === "done" && game().day === n + 1 && day(n).tag === `day-${n}`, J([c, tk(1).state, day(n)]));
    const before = J([scores("Ana", "Bo", "Cy"), windfalls(n), tk(2).state]);
    await cron();
    check("a rerun pays nothing twice and the board never runs twice (one windfall line, the same scores)", J([scores("Ana", "Bo", "Cy"), windfalls(n), tk(2).state]) === before && windfalls(n) === 1, before);
  }

  console.log("a chain: what round 2 changes lets round 3 pay (rule 803.2)");
  {
    // Cy's rule change passes (+10 at round 1). The board gives Ana +5, which pays W3 (5): round 2. While round 2 deploys Bo gets 5 points (no rule gives
    // points from a build today; the test raises his score where such a rule would), so the payments after round 2 pay Bo's W4 (5): round 3.
    const n = game().day;
    zero();
    d1(state, `UPDATE tickets SET state = 'Shelved' WHERE id = 'pn-t2'`);
    seed(3, "Ana", "Ready", { price: 5 });
    seed(4, "Bo", "Ready", { price: 5 });
    seed(5, "Cy", "Ready", { price: 25 });   // Cy's +10 is not enough: it stays Ready all night
    ruleChange("pn-c1", 901, "Cy", n);
    await midnight();
    const p1 = (await mod("GET", "pending")).data.job;
    check("round 1: the rule change, nothing to build", J(p1?.passed?.map((x) => x.number)) === "[901]" && J(p1?.builds ?? []) === "[]", J(p1));
    const c1 = await mod("POST", `days/${n}/claim`, { sha: SHA("b"), outcomes: [{ number: 901, seq: 1, applied: true, commit: SHA("b") }], builds: [], tag: `day-${n}` });
    dev("bundle_sha:paynight", SHA("b"));
    await cron();
    check("round 1 live: Cy +10, then the board (Ana +5), then the payments: W3 Building, W4 and W5 wait; processing", c1.status === 200 && score("Cy") === 10 && windfalls(n) === 1 && tk(3).state === "Building" && tk(4).state === "Ready" && tk(5).state === "Ready" && day(n).status === "processing",
      J([c1, scores("Ana", "Bo", "Cy"), tk(3).state, tk(4).state, day(n).status]));
    const c2 = await mod("POST", `days/${n}/claim`, { sha: SHA("c"), outcomes: [], tag: `day-${n}.1`, builds: [{ ticket: "W3", outcome: "built", commit: SHA("c") }] });
    d1(state, `UPDATE players SET score = score + 5 WHERE id = '${id.Bo}'`);
    dev("bundle_sha:paynight", SHA("c"));
    await cron();
    check("round 2 live: W3 Done; the payments pay W4 (Bo's 5): round 3, the night back to the moderator", c2.status === 200 && tk(3).state === "Done" && tk(4).state === "Building" && tk(4).paid === 5 && score("Bo") === 0 && day(n).status === "processing", J([c2, tk(3).state, tk(4), day(n).status]));
    const p3 = (await mod("GET", "pending")).data.job;
    check("round 3: pending lists only W4", J(p3?.builds?.map((b) => b.ticket)) === J(["W4"]), J(p3));
    const c3 = await mod("POST", `days/${n}/claim`, { sha: SHA("d"), outcomes: [], tag: `day-${n}.2`, builds: [{ ticket: "W4", outcome: "built", commit: SHA("d") }] });
    dev("bundle_sha:paynight", SHA("d"));
    await cron();
    check("round 3 (day-N.2) live: W4 Done; nothing new to pay, so the night ends; the board ran once all night", c3.status === 200 && tk(4).state === "Done" && tk(5).state === "Ready" && day(n).status === "done" && day(n).tag === `day-${n}.2` && windfalls(n) === 1,
      J([c3, tk(4).state, day(n), windfalls(n)]));
  }

  console.log("no round opens inside SECOND_ROUND_MIN of 3:00 am (rule 107.6)");
  {
    const n = game().day;
    zero();
    d1(state, `UPDATE tickets SET state = 'Shelved' WHERE id = 'pn-t5'`);
    seed(6, "Ana", "Ready", { price: 5 });
    ruleChange("pn-c2", 902, "Bo", n);
    const d = await midnight();
    const c = await mod("POST", `days/${n}/claim`, { sha: SHA("e"), outcomes: [{ number: 902, seq: 1, applied: true, commit: SHA("e") }], builds: [], tag: `day-${n}` });
    dev("clock", plus(day(n).deadline_at || d.deadline_at, -10));
    dev("bundle_sha:paynight", SHA("e"));
    await cron();
    check("live at 2:50: the board's +5 pays W6, which stays Approved (queued) and the night ends with no other round", c.status === 200 && tk(6).state === "Approved" && tk(6).paid === 5 && tk(6).queue_pos > 0 && day(n).status === "done" && game().day === n + 1,
      J([c, tk(6), day(n)]));
    await midnight();
    check("the next count starts it (Building)", tk(6).state === "Building" && tk(6).build_start_day === n + 1, J(tk(6)));
    const c2 = await mod("POST", `days/${n + 1}/claim`, { sha: SHA("f"), outcomes: [], tag: `day-${n + 1}`, builds: [{ ticket: "W6", outcome: "built", commit: SHA("f") }] });
    dev("bundle_sha:paynight", SHA("f"));
    await cron();
    check("(and it is built that night)", c2.status === 200 && tk(6).state === "Done" && day(n + 1).status === "done", J([c2, tk(6).state, day(n + 1)]));
  }

  console.log("the Era is decided once, when the night's last round is settled (rules 402.2, 402.3, 801.4)");
  {
    // Ana has 92; her rule change passes (+10 = 102: past the 100 that wins, in round 1). The board then gives her +5 (107), and the payments take W7's 5 (102)
    // and build it in round 2. The Era ends only when round 2 is settled: her later points counted, her payment made before the reset.
    const n = game().day;
    zero();
    d1(state, `UPDATE players SET score = 92 WHERE id = '${id.Ana}'`);
    seed(7, "Ana", "Ready", { price: 5 });
    ruleChange("pn-c3", 903, "Ana", n);
    await midnight();
    const c1 = await mod("POST", `days/${n}/claim`, { sha: SHA("1"), outcomes: [{ number: 903, seq: 1, applied: true, commit: SHA("1") }], builds: [], tag: `day-${n}` });
    dev("bundle_sha:paynight", SHA("1"));
    await cron();
    check("round 1 live: Ana passed 100, but the Era is still open; her board +5 counted and W7 is paid out of it (102) and Building", c1.status === 200 && eras().length === 1 && eras()[0].ended_day === null && score("Ana") === 102 && tk(7).state === "Building" && day(n).status === "processing",
      J([c1, eras(), score("Ana"), tk(7).state, day(n).status]));
    const c2 = await mod("POST", `days/${n}/claim`, { sha: SHA("2"), outcomes: [], tag: `day-${n}.1`, builds: [{ ticket: "W7", outcome: "built", commit: SHA("2") }] });
    dev("bundle_sha:paynight", SHA("2"));
    await cron();
    const e = eras();
    check("round 2 settled: W7 Done, the night closes and only then the Era ends: Ana is Champion with her final 102, every score back to 0, Era 2 opens tomorrow",
      c2.status === 200 && tk(7).state === "Done" && day(n).status === "done" && e[0].ended_day === n && e[0].champion_id === id.Ana && JSON.parse(e[0].final_scores)[id.Ana] === 102 && J(scores("Ana", "Bo", "Cy")) === "[0,0,0]" && e[1]?.n === 2 && e[1]?.started_day === n + 1,
      J([tk(7).state, day(n), e, scores("Ana", "Bo", "Cy")]));
    const lines = d1(state, `SELECT kind, night_seq FROM events WHERE game_id = '${gid}' AND day = ${n} AND kind IN ('era_ended', 'commission_done', 'points') ORDER BY night_seq`).map((r) => r.kind);
    check("History tells the Era's end after everything else the night did", lines[lines.length - 1] === "era_ended" && lines.filter((k) => k === "era_ended").length === 1, J(lines));
    const ns = (await mod("GET", "night-state")).data;
    check("the next night's rules are told (ctx.eraEnded, rule 614's Mole Holes): Era 1, ended on this night, Ana the Champion", ns?.day === n + 1 && ns?.eraEnded?.era === 1 && ns.eraEnded.day === n && ns.eraEnded.champion === id.Ana, J(ns?.eraEnded));
    await cron();
    check("a rerun ends nothing twice", eras().length === 2 && d1(state, `SELECT COUNT(*) AS c FROM events WHERE game_id = '${gid}' AND kind = 'era_ended'`)[0].c === 1, J(eras()));
  }
  {
    // Bo has 92; his rule change passes (+10 = 102), and his Ready W8 (8) is paid the same night (94): points paid no longer count toward winning (801.4), so no Era ends.
    const n = game().day;
    zero();
    d1(state, `UPDATE players SET score = 92 WHERE id = '${id.Bo}'`);
    seed(8, "Bo", "Ready", { price: 8 });
    ruleChange("pn-c4", 904, "Bo", n);
    await midnight();
    await mod("POST", `days/${n}/claim`, { sha: SHA("3"), outcomes: [{ number: 904, seq: 1, applied: true, commit: SHA("3") }], builds: [], tag: `day-${n}` });
    dev("bundle_sha:paynight", SHA("3"));
    await cron();
    await mod("POST", `days/${n}/claim`, { sha: SHA("4"), outcomes: [], tag: `day-${n}.1`, builds: [{ ticket: "W8", outcome: "built", commit: SHA("4") }] });
    dev("bundle_sha:paynight", SHA("4"));
    await cron();
    check("Bo reached 102 in round 1 and paid 8: he ends the night with 94 and no Era ends", day(n).status === "done" && tk(8).state === "Done" && score("Bo") === 94 && eras().length === 2 && eras()[1].ended_day === null, J([day(n), score("Bo"), eras()]));
    const ns = (await mod("GET", "night-state")).data;
    check("and the night after tells its rules of no Era (each Era is told to one board)", ns?.day === n + 1 && ns?.eraEnded === null, J(ns?.eraEnded));
  }

  console.log("a board replayed for a past night still decides the Era from its points (rule 402.2; the moderator route replay-board, rule 107.6)");
  {
    // Bo's night closed with no Era. Say its board had not run: the operator replays it the next day, after that night closed, and its windfall (+5) takes Ana from 97 to 102.
    const m = game().day - 1;
    d1(state, `UPDATE days SET board_at = NULL WHERE game_id = '${gid}' AND n = ${m}`);
    d1(state, `DELETE FROM events WHERE game_id = '${gid}' AND day = ${m} AND phase = 'night' AND (kind = 'rule_log' OR (kind = 'points' AND text LIKE '%windfall%'))`);
    zero();
    d1(state, `UPDATE players SET score = 97 WHERE id = '${id.Ana}'`);
    const r = await mod("POST", "replay-board", { day: m });
    const e = eras();
    check("replayed: the windfall gives Ana 102 and the Era ends on that night (Ana Champion, her 102 kept, scores back to 0)", r.status === 200 && e.length === 3 && e[1].ended_day === m && e[1].champion_id === id.Ana && JSON.parse(e[1].final_scores)[id.Ana] === 102 && score("Ana") === 0,
      J([r, e, score("Ana")]));
  }

  console.log("an Era a landing ended today: tonight's board is told, and the night's close ends no second one (rule 402.3)");
  {
    // What a landing (scripts/landed-proposal.mjs, landedEnactStatements) leaves when it wins an Era during day n: that Era ended on day n, the next one opens on day n + 1.
    const n = game().day;
    const open = eras().find((x) => x.ended_day === null);
    d1(state, `UPDATE eras SET ended_day = ${n}, champion_id = '${id.Bo}', final_scores = '{}' WHERE game_id = '${gid}' AND n = ${open.n}`);
    d1(state, `INSERT INTO eras (game_id, n, started_day) VALUES ('${gid}', ${open.n + 1}, ${n + 1})`);
    zero();
    d1(state, `UPDATE players SET score = 97 WHERE id = '${id.Ana}'`);
    const ns = (await mod("GET", "night-state")).data;
    check("tonight's board is told of the Era the landing ended today", ns?.day === n && ns?.eraEnded?.era === open.n && ns.eraEnded.day === n, J(ns?.eraEnded));
    await midnight();
    check("the windfall takes Ana to 102, but the night already ended an Era: no second one, her points stay", day(n).status === "done" && score("Ana") === 102 && eras().length === open.n + 1 && eras()[open.n].ended_day === null, J([day(n), score("Ana"), eras()]));
  }
} catch (e) {
  fail++; console.log("  FAIL  harness:", e?.stack || e);
  if (srv) console.log(srv.log().slice(-3000));
} finally {
  if (srv) await srv.stop();
  if (stub) await stub.stop();
}
console.log(`${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
