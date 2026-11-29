// Items given by a rule without an action (rule 704.1; capability `item-grants`, no migration): a real `wrangler dev` on a throwaway LOCAL D1 with the fixture game `granted`. Its rule 708
// (a TEST FIXTURE, not a rule of any real game): each player starts with 3 Pinecones (W11), given as they join (onJoin) or, for a player already in the game, at night, once; and each living
// player gets 1 Flower (W4) at the start of every day (a night grant with no once). Nights are run by the scheduled cron on a stepped clock (nothing is posted). Run: node tests/item-grants.mjs
import { readFileSync } from "node:fs";
import { ROOT, client, createGame, d1, freePort, join, migrate, newState, startRulesStub, startServer } from "./lib.mjs";

let pass = 0, fail = 0;
const check = (name, ok, detail = "") => { if (ok) { pass++; console.log(`  ok    ${name}`); } else { fail++; console.log(`  FAIL  ${name}${detail ? "  -> " + detail : ""}`); } };
const J = JSON.stringify;
const state = newState();
let srv, stub;
try {
  migrate(state);
  stub = await startRulesStub(await freePort(), { "/busterbenson/granted/main/RULES.md": readFileSync(ROOT + "/tests/fixtures/games/granted/RULES.md", "utf8") });
  const g = await createGame(state, { slug: "granted", name: "Granted", max: 6, rulesBase: stub.base, repo: "busterbenson/granted" });
  d1(state, "CREATE TABLE IF NOT EXISTS dev_controls (key TEXT PRIMARY KEY, value TEXT)");
  const setClock = (iso) => d1(state, `INSERT INTO dev_controls (key, value) VALUES ('clock', '${iso}') ON CONFLICT (key) DO UPDATE SET value = excluded.value`);
  setClock("2026-03-08T19:00:00.000Z");
  srv = await startServer(state, await freePort(), ["DEV_MODE=1", "SITE_URL=http://granted.test", `RULES_BASE_URL=${stub.base}`, "RNG_SEED=item-grants-test"]);
  const A = srv.base;
  const gid = d1(state, "SELECT id FROM games WHERE slug = 'granted'")[0].id;
  const pid = (n) => d1(state, `SELECT id FROM players WHERE game_id = '${gid}' AND display_name = '${n}'`)[0].id;
  const held = (n, e) => d1(state, `SELECT COALESCE(SUM(count), 0) AS n FROM player_items WHERE game_id = '${gid}' AND player_id = '${pid(n)}' AND entry_id = '${e}'`)[0].n;
  const moves = (n, e) => d1(state, `SELECT grant_id, rule, day FROM item_moves WHERE game_id = '${gid}' AND player_id = '${pid(n)}' AND entry_id = '${e}' AND kind = 'grant' ORDER BY id`);
  const lines = (n) => d1(state, `SELECT text, phase, day, night_seq FROM events WHERE game_id = '${gid}' AND kind = 'item_granted' AND player_id = '${pid(n)}' ORDER BY id`);
  const cron = async () => { const r = await fetch(`${A}/__scheduled?cron=*/5+*+*+*+*`, { signal: AbortSignal.timeout(30000) }); await r.text(); return r.status; };
  const day = (n) => d1(state, `SELECT status, board_at FROM days WHERE game_id = '${gid}' AND n = ${n}`)[0];

  console.log("a join gives the joiner the start pack (onJoin)");
  const ana = await join(A, "granted", g.code, { email: "ana@example.com", name: "Ana", color: "teal" });
  const bo = await join(A, "granted", g.code, { email: "bo@example.com", name: "Bo", color: "cobalt" });
  check("Ana and Bo each hold 3 Pinecones the moment they join, and nothing else", held("Ana", "I1") === 3 && held("Bo", "I1") === 3 && held("Ana", "I2") === 0, J([held("Ana", "I1"), held("Bo", "I1")]));
  check("one item_moves row each: a grant recorded as rule:start-pack, by rule 708", J(moves("Ana", "I1")) === J([{ grant_id: "rule:start-pack", rule: 708, day: null }]), J(moves("Ana", "I1")));
  const ev = d1(state, `SELECT kind, text FROM events WHERE game_id = '${gid}' AND player_id = '${pid("Ana")}' OR (game_id = '${gid}' AND kind = 'player_joined' AND text LIKE 'Ana%') ORDER BY id`);
  const joinAt = d1(state, `SELECT id FROM events WHERE game_id = '${gid}' AND kind = 'player_joined' AND text LIKE '%Ana%'`)[0].id, grantAt = d1(state, `SELECT id FROM events WHERE game_id = '${gid}' AND kind = 'item_granted' AND player_id = '${pid("Ana")}'`)[0].id;
  check("History reads 'Ana joined' and then 'Ana got 3 of Pinecone (I1).'", joinAt < grantAt && /^Ana got 3 of Pinecone \(I1\)\.$/.test(lines("Ana")[0].text), J(ev));

  console.log("night 1: a player who predates the grant gets the start pack once; the Flower comes to everyone, every night");
  // Bo stands for a player who was in the game before rule 708: he never got the pack at the join.
  d1(state, `DELETE FROM player_items WHERE game_id = '${gid}' AND player_id = '${pid("Bo")}'; DELETE FROM item_moves WHERE game_id = '${gid}' AND player_id = '${pid("Bo")}'; DELETE FROM events WHERE game_id = '${gid}' AND kind = 'item_granted' AND player_id = '${pid("Bo")}'`);
  d1(state, `UPDATE games SET status = 'playing' WHERE id = '${gid}'`);
  await client(A).get("/granted/api/day");
  setClock("2026-03-09T07:00:05.000Z");
  await cron();
  check("the night's board ran (board_at is set)", day(1).board_at !== null, J(day(1)));
  check("Ana (got the pack at the join) still holds 3 Pinecones, and 1 Flower; Bo holds 3 Pinecones and 1 Flower", held("Ana", "I1") === 3 && held("Ana", "I2") === 1 && held("Bo", "I1") === 3 && held("Bo", "I2") === 1, J([held("Ana", "I1"), held("Ana", "I2"), held("Bo", "I1"), held("Bo", "I2")]));
  check("Ana's once-grant was skipped: one row for the Pinecones (the join's), one for the Flower", moves("Ana", "I1").length === 1 && moves("Ana", "I2").length === 1 && moves("Bo", "I1").length === 1, J([moves("Ana", "I1"), moves("Bo", "I1")]));
  const night = lines("Bo");
  check("Bo's night lines are in the night's order (phase night, day 1, night_seq set): 'got 3 of Pinecone', then 'got a Flower'", night.length === 2 && night.every((l) => l.phase === "night" && l.day === 1 && l.night_seq > 0) && night[0].night_seq < night[1].night_seq && /3 of Pinecone/.test(night[0].text) && /got a Flower \(I2\)/.test(night[1].text), J(night));
  check("the rows say rule 708 and day 1; the Pinecone's carries the once id, the Flower's no id", J(moves("Bo", "I1")) === J([{ grant_id: "rule:start-pack", rule: 708, day: 1 }]) && J(moves("Bo", "I2")) === J([{ grant_id: null, rule: 708, day: 1 }]), J([moves("Bo", "I1"), moves("Bo", "I2")]));
  await cron();
  check("a second cron on the same night grants nothing more", held("Bo", "I2") === 1 && held("Ana", "I2") === 1 && lines("Bo").length === 2);

  console.log("a joiner during play, then night 2");
  const cy = await join(A, "granted", g.code, { email: "cy@example.com", name: "Cy", color: "jade" });
  check("Cy gets 3 Pinecones at the join, and no Flower until the night", held("Cy", "I1") === 3 && held("Cy", "I2") === 0, J([held("Cy", "I1"), held("Cy", "I2")]));
  setClock("2026-03-10T07:00:05.000Z");
  await cron();
  check("night 2: Flower 2 for Ana and Bo, 1 for Cy; Pinecones unchanged for all three (once means once)", held("Ana", "I2") === 2 && held("Bo", "I2") === 2 && held("Cy", "I2") === 1 && held("Ana", "I1") === 3 && held("Bo", "I1") === 3 && held("Cy", "I1") === 3,
    J(["Ana", "Bo", "Cy"].map((n) => [held(n, "I1"), held(n, "I2")])));
  check("no player has more than one Pinecone grant on record", ["Ana", "Bo", "Cy"].every((n) => moves(n, "I1").length === 1));
  check("night 2 is done and its lines are on night 2", day(2).board_at !== null && lines("Ana").filter((l) => l.day === 2).length === 1);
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
