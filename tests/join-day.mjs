// The day each player joined, readable by a night rule (rule 512.4; capability `join-day`; no migration): the pure parts, then a real `wrangler dev` on a throwaway LOCAL D1 with the fixture
// game `joined`. Its rule 708 (a TEST FIXTURE, not a rule of any real game): a player who joined after day 1 gets 1 Flower (W4) the first night, once. Nights run by the scheduled cron on a
// stepped clock. Run: node tests/join-day.mjs
import { readFileSync } from "node:fs";
import { ROOT, client, createGame, d1, freePort, join, migrate, newState, startRulesStub, startServer } from "./lib.mjs";
import { joinedDayOf } from "../src/engine/capabilities/join-day.js";
import { makeCtx } from "../src/engine/testing.js";

let pass = 0, fail = 0;
const check = (name, ok, detail = "") => { if (ok) { pass++; console.log(`  ok    ${name}`); } else { fail++; console.log(`  FAIL  ${name}${detail ? "  -> " + detail : ""}`); } };
const J = JSON.stringify;

console.log("the pure parts");
const days = [{ n: 1, starts_at: "2026-03-09T08:00:00.000Z" }, { n: 2, starts_at: "2026-03-10T08:00:00.000Z" }, { n: 3, starts_at: "2026-03-11T08:00:00.000Z" }];
check("joinedDayOf: before day 1 is 0; during a day it is that day; at the exact start it is that day; during the lock after a day it is still that day; no join time is null",
  joinedDayOf("2026-03-08T19:00:00.000Z", days) === 0 && joinedDayOf("2026-03-10T12:00:00.000Z", days) === 2 && joinedDayOf("2026-03-10T08:00:00.000Z", days) === 2 && joinedDayOf("2026-03-10T07:59:59.999Z", days) === 1
  && joinedDayOf(null, days) === null && joinedDayOf("2026-03-08T19:00:00.000Z", []) === 0, J([joinedDayOf("2026-03-08T19:00:00.000Z", days), joinedDayOf("2026-03-10T12:00:00.000Z", days), joinedDayOf("2026-03-10T07:59:59.999Z", days)]));
check("ctx.players[i].joinedDay is the whole number the host gives, null when it does not know (the turn guard's light context, a test with none)",
  J(makeCtx({ players: [{ ref: "a", x: 0, y: 0, joinedDay: 0 }, { ref: "b", x: 1, y: 0, joinedDay: 3 }, { ref: "c", x: 2, y: 0 }, { ref: "d", x: 3, y: 0, joinedDay: -1 }, { ref: "e", x: 4, y: 0, joinedDay: 1.5 }] }).players.map((p) => p.joinedDay)) === J([0, 3, null, null, null]));

console.log("the server path");
const state = newState();
let srv, stub;
try {
  migrate(state);
  stub = await startRulesStub(await freePort(), { "/busterbenson/joined/main/RULES.md": readFileSync(ROOT + "/tests/fixtures/games/joined/RULES.md", "utf8") });
  const g = await createGame(state, { slug: "joined", name: "Joined", max: 8, rulesBase: stub.base, repo: "busterbenson/joined" });
  d1(state, "CREATE TABLE IF NOT EXISTS dev_controls (key TEXT PRIMARY KEY, value TEXT)");
  const setClock = (iso) => d1(state, `INSERT INTO dev_controls (key, value) VALUES ('clock', '${iso}') ON CONFLICT (key) DO UPDATE SET value = excluded.value`);
  setClock("2026-03-08T18:00:00.000Z");
  srv = await startServer(state, await freePort(), ["DEV_MODE=1", "SITE_URL=http://joined.test", `RULES_BASE_URL=${stub.base}`, "RNG_SEED=join-day-test"]);
  const A = srv.base;
  const gid = d1(state, "SELECT id FROM games WHERE slug = 'joined'")[0].id;
  const pid = (n) => d1(state, `SELECT id FROM players WHERE game_id = '${gid}' AND display_name = '${n}'`)[0].id;
  const flowers = (n) => d1(state, `SELECT COALESCE(SUM(count), 0) AS n FROM player_items WHERE game_id = '${gid}' AND player_id = '${pid(n)}' AND entry_id = 'I2'`)[0].n;
  const grants = (n) => d1(state, `SELECT grant_id, rule, day FROM item_moves WHERE game_id = '${gid}' AND player_id = '${pid(n)}' AND entry_id = 'I2' AND kind = 'grant' ORDER BY id`);
  const cron = async () => { const r = await fetch(`${A}/__scheduled?cron=*/5+*+*+*+*`, { signal: AbortSignal.timeout(30000) }); await r.text(); return r.status; };
  const day = (n) => d1(state, `SELECT status, board_at FROM days WHERE game_id = '${gid}' AND n = ${n}`)[0];

  // A join stamps the real time (joined_at is the wall clock, as the vote rule 104.2 reads it); the test stamps the stepped clock's instead, as the day rows are.
  const joinedAt = (name, iso) => d1(state, `UPDATE players SET joined_at = '${iso}' WHERE game_id = '${gid}' AND display_name = '${name}'`);
  await join(A, "joined", g.code, { email: "ana@example.com", name: "Ana", color: "teal" });   // setup: before day 1
  joinedAt("Ana", "2026-03-08T18:00:00.000Z");
  d1(state, `UPDATE games SET status = 'playing' WHERE id = '${gid}'`);
  setClock("2026-03-08T19:00:00.000Z");
  await client(A).get("/joined/api/day");   // opens day 1 at 19:00
  setClock("2026-03-09T01:00:00.000Z");
  const day1 = d1(state, `SELECT starts_at, ends_at FROM days WHERE game_id = '${gid}' AND n = 1`)[0];
  check("day 1 is open and the clock stands inside it", !!day1 && day1.starts_at <= "2026-03-09T01:00:00.000Z" && "2026-03-09T01:00:00.000Z" < day1.ends_at, J(day1));
  await join(A, "joined", g.code, { email: "bo@example.com", name: "Bo", color: "cobalt" });   // day 1
  joinedAt("Bo", "2026-03-09T01:00:00.000Z");
  setClock(new Date(Date.parse(day1.ends_at) + 5000).toISOString());
  await cron();
  check("night 1 ran (its board is done) and nobody joined after day 1, so nobody got a Flower", !!day(1).board_at && flowers("Ana") === 0 && flowers("Bo") === 0, J([day(1), flowers("Ana"), flowers("Bo")]));
  const day2 = d1(state, `SELECT starts_at, ends_at FROM days WHERE game_id = '${gid}' AND n = 2`)[0];
  check("day 2 opened", !!day2, J(day2));
  setClock(new Date(Date.parse(day2.starts_at) + 3600e3).toISOString());
  await join(A, "joined", g.code, { email: "cy@example.com", name: "Cy", color: "jade" });   // day 2: joined after day 1
  joinedAt("Cy", new Date(Date.parse(day2.starts_at) + 3600e3).toISOString());
  check("a joiner on day 2 is given nothing at the join (the fixture rule acts at night)", flowers("Cy") === 0);
  setClock(new Date(Date.parse(day2.ends_at) + 5000).toISOString());
  await cron();
  check("night 2: Cy, who joined after day 1, gets 1 Flower; Ana (setup) and Bo (day 1) get none", !!day(2).board_at && flowers("Cy") === 1 && flowers("Ana") === 0 && flowers("Bo") === 0, J([day(2), flowers("Cy"), flowers("Ana"), flowers("Bo")]));
  check("the Flower is a once-grant of rule 708 on day 2", J(grants("Cy")) === J([{ grant_id: "rule:late-flower", rule: 708, day: 2 }]), J(grants("Cy")));
  await cron();
  check("a second cron on the same night grants nothing more", flowers("Cy") === 1);
  const day3 = d1(state, `SELECT starts_at, ends_at FROM days WHERE game_id = '${gid}' AND n = 3`)[0];
  setClock(new Date(Date.parse(day3.ends_at) + 5000).toISOString());
  await cron();
  check("night 3: nobody gets it again (once means once)", !!day(3).board_at && flowers("Cy") === 1 && flowers("Ana") === 0, J([day(3), flowers("Cy")]));
} catch (e) {
  fail++;
  console.log("  FAIL  harness error:", e?.stack || e);
  if (srv) console.log(srv.log().slice(-2500));
} finally {
  await srv?.stop();
  await stub?.stop();
}
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
