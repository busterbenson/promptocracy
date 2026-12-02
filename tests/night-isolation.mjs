// One night rule that fails is skipped, never the whole night (rule 107.6; Rickshaw night 8, when 401.2's points held the board until the deadline and the night
// ended with no board at all). A real `wrangler dev` on a throwaway LOCAL D1 with the fixture game `skipping`: the `mover` rules plus rule 507 (its night code always
// throws) and rule 508 (each night the first living player gets 100 points, this game's eras.points_to_win, and the night's log says so).
//   night 1: 507 is skipped with a History line; 602's hostile creature still appears; 508's log line and points land; the points end the Era on a night nothing was
//            enacted (402.2); the moderator's pending route lists the skip on the processed day (moderator/process-day.mjs writes the notification).
//   night 2: the whole board fails: the lock holds before the deploy deadline; past it the night ends, History says the board did not run, and pending lists it.
// Nights are run by the scheduled cron on a stepped clock (nothing is posted). Run: node tests/night-isolation.mjs. Nothing here touches Cloudflare.
import { createHash } from "node:crypto";
import { rmSync } from "node:fs";
import { createGame, d1, freePort, join, migrate, newState, startRulesStub, startServer, client } from "./lib.mjs";
import { DEPLOY_GRACE_MINUTES } from "../src/lib/votes.js";
import { deadlineAfter } from "../src/lib/day-gate.js";

let pass = 0, fail = 0;
const check = (name, ok, detail = "") => { if (ok) { pass++; console.log(`  ok    ${name}`); } else { fail++; console.log(`  FAIL  ${name}${detail ? "  -> " + detail : ""}`); } };
const J = JSON.stringify;
const TOKEN = "mod-token-night-isolation-0123456789";
const state = newState();
let srv, stub;
try {
  migrate(state);
  stub = await startRulesStub(await freePort(), { "/busterbenson/skipping/main/RULES.md": "# Rules\n" });
  const g = await createGame(state, { slug: "skipping", name: "Skipping", max: 4, rulesBase: stub.base, repo: "busterbenson/skipping" });
  d1(state, "CREATE TABLE IF NOT EXISTS dev_controls (key TEXT PRIMARY KEY, value TEXT)");
  const setDev = (key, value) => value === null ? d1(state, `DELETE FROM dev_controls WHERE key = '${key}'`)
    : d1(state, `INSERT INTO dev_controls (key, value) VALUES ('${key}', '${value}') ON CONFLICT (key) DO UPDATE SET value = excluded.value`);
  const setClock = (iso) => setDev("clock", iso);
  setClock("2026-03-08T19:00:00.000Z");
  srv = await startServer(state, await freePort(), ["DEV_MODE=1", "SITE_URL=http://skipping.test", `RULES_BASE_URL=${stub.base}`, "RNG_SEED=night-isolation-test"]);
  const A = srv.base;
  await join(A, "skipping", g.code, { email: "ana@example.com", name: "Ana", color: "teal" });
  await join(A, "skipping", g.code, { email: "bo@example.com", name: "Bo", color: "cobalt" });
  const gid = d1(state, "SELECT id FROM games WHERE slug = 'skipping'")[0].id;
  d1(state, `UPDATE games SET status = 'playing', moderator_token_hash = '${createHash("sha256").update(TOKEN).digest("hex")}' WHERE id = '${gid}'`);
  const events = (kind) => d1(state, `SELECT text, day, args FROM events WHERE game_id = '${gid}' AND kind = '${kind}' ORDER BY id`);
  const day = (n) => d1(state, `SELECT status, board_at, deadline_at, ends_at, last_error FROM days WHERE game_id = '${gid}' AND n = ${n}`)[0];
  const cron = async () => { const r = await fetch(`${A}/__scheduled?cron=*/5+*+*+*+*`, { signal: AbortSignal.timeout(30000) }); await r.text(); };
  const pending = async () => (await fetch(`${A}/skipping/api/moderator/pending`, { headers: { authorization: `Bearer ${TOKEN}` }, signal: AbortSignal.timeout(20000) })).json();
  await client(A).get("/skipping/api/day");
  // The players stand far apart, so the night's hostile creature (602.3) cannot reach or bite anyone.
  const ids = d1(state, `SELECT id FROM players WHERE game_id = '${gid}' ORDER BY rowid`).map((r) => r.id);
  d1(state, `UPDATE players SET x = -3, y = -3, z = 0 WHERE id = '${ids[0]}'`);
  d1(state, `UPDATE players SET x = 3, y = 3, z = 0 WHERE id = '${ids[1]}'`);

  console.log("night 1: rule 507 throws; the rest of the night runs");
  setClock("2026-03-09T07:00:05.000Z");
  await cron();
  const skipped = events("rule_skipped");
  check("the board ran on its first tick (board_at set) and day 1 is done, with no error kept", day(1)?.board_at !== null && day(1)?.status === "done" && !day(1)?.last_error, J(day(1)));
  check("History names the skipped rule and why, in plain words, once", skipped.length === 1 && skipped[0].text === "Rule 507 didn't act tonight: its code failed (the tripwire snapped)." && skipped[0].day === 1
    && JSON.parse(skipped[0].args).rule === 507, J(skipped));
  check("the other night rules still acted: 602's hostile creature appeared", events("appeared").length === 1 && d1(state, `SELECT COUNT(*) AS n FROM creatures WHERE game_id = '${gid}'`)[0].n === 1, J(events("appeared")));
  check("508's log effect is allowed at night: its line is in History as the rule wrote it", events("rule_log").length === 1 && events("rule_log")[0].text === "A windfall blew in (508.1)." && JSON.parse(events("rule_log")[0].args).rule === 508, J(events("rule_log")));
  // 402.2: 508's 100 points (this game's eras.points_to_win) end the Era on a night nothing was enacted.
  const era = d1(state, `SELECT n, ended_day, champion_id, final_scores FROM eras WHERE game_id = '${gid}' ORDER BY n`);
  const won = events("era_ended");
  check("the night's points ended the Era on a night with nothing enacted: Era 1 ended on day 1 with a Champion, its final scores kept, Era 2 opens on day 2",
    era.length === 2 && era[0].ended_day === 1 && ids.includes(era[0].champion_id) && JSON.parse(era[0].final_scores)[era[0].champion_id] === 100 && era[1].n === 2 && won.length === 1 && /Era 1 ended\. .* reached 100 points and is the Champion\./.test(won[0].text), J([era, won]));
  check("everyone's points went back to 0 (402.3), after the night's +100 was written", d1(state, `SELECT SUM(score) AS s FROM players WHERE game_id = '${gid}'`)[0].s === 0 && events("points").length === 1 && events("points")[0].text === "+100: a windfall (508.1)", J(events("points")));
  const p1 = await pending();
  const d1row = (p1.processed ?? []).find((d) => d.n === 1);
  check("the moderator's pending route lists the skip on the processed day (board_problems), so Chalant is told", J(d1row?.board_problems) === J(["Rule 507 didn't act tonight: its code failed (the tripwire snapped)."]), J(p1.processed));
  await cron();
  check("a later tick writes nothing twice (one skip line, one creature, one Era end)", events("rule_skipped").length === 1 && events("appeared").length === 1 && events("era_ended").length === 1);

  console.log("night 2: the whole board fails");
  setDev("board_fail", "boom");
  setClock("2026-03-10T07:00:05.000Z");
  await cron();
  check("before the deploy deadline the lock holds (the night is retried) and History does not yet say the board failed", day(2)?.status !== "done" && day(2)?.board_at === null && events("board_failed").length === 0, J(day(2)));
  // A quiet night has no deadline_at of its own: the board reads the 3 am after the day ended, as here (src/lib/day.ts nightBoard).
  const deadline = Date.parse(day(2).deadline_at || "") || deadlineAfter("America/Los_Angeles", Date.parse(day(2).ends_at));
  setClock(new Date(deadline + DEPLOY_GRACE_MINUTES * 60_000 + 60_000).toISOString());
  await cron();
  const bf = events("board_failed");
  check("past the deploy deadline the night ends without its board, never silently: one History line says the board did not run", day(2)?.status === "done" && day(2)?.board_at === null && bf.length === 1 && bf[0].day === 2
    && bf[0].text === "The night's board did not run tonight: no creature, item or night rule acted. Chalant has been told.", J([day(2), bf]));
  const d2row = ((await pending()).processed ?? []).find((d) => d.n === 2);
  check("the pending route lists the failed board on day 2, so the moderator writes the notification", J(d2row?.board_problems) === J([bf[0]?.text]), J(d2row));
  setDev("board_fail", null);
} catch (e) {
  fail++;
  console.log("  FAIL  harness error:", e?.stack || e);
  if (srv) console.log(srv.log().slice(-2500));
} finally {
  await srv?.stop();
  await stub?.stop();
  try { rmSync(state, { recursive: true, force: true }); } catch {}
}
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
