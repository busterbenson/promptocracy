// A structure leaves the board (rule 701.5; capability `structures`, the remove effect, no migration): a real `wrangler dev` on a throwaway LOCAL D1 with the fixture game `granted`. Its rule 709
// (a TEST FIXTURE, not a rule of any real game): the first living player to step onto a Treasure Chest takes it off the board and gets 2 Gold coins (afterAction: remove + grant, in the move's batch);
// a Mirage is gone by the next day (the night removes it). Structures are put on the board with direct INSERTs into the throwaway local D1 (nothing is posted). Run: node tests/structure-remove.mjs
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
  srv = await startServer(state, await freePort(), ["DEV_MODE=1", "SITE_URL=http://granted.test", `RULES_BASE_URL=${stub.base}`, "RNG_SEED=structure-remove-test"]);
  const A = srv.base;
  const gid = d1(state, "SELECT id FROM games WHERE slug = 'granted'")[0].id;
  const ana = await join(A, "granted", g.code, { email: "ana@example.com", name: "Ana", color: "teal" });
  const bo = await join(A, "granted", g.code, { email: "bo@example.com", name: "Bo", color: "cobalt" });
  const cy = await join(A, "granted", g.code, { email: "cy@example.com", name: "Cy", color: "jade" });
  const dee = await join(A, "granted", g.code, { email: "dee@example.com", name: "Dee", color: "vermilion" });
  d1(state, `UPDATE games SET status = 'playing' WHERE id = '${gid}'`);
  await client(A).get("/granted/api/day");   // opens day 1
  const pid = (n) => d1(state, `SELECT id FROM players WHERE game_id = '${gid}' AND display_name = '${n}'`)[0].id;
  const put = (n, x, y) => d1(state, `UPDATE players SET x = ${x}, y = ${y}, z = 0 WHERE game_id = '${gid}' AND display_name = '${n}'`);
  const at = (n) => d1(state, `SELECT x, y FROM players WHERE game_id = '${gid}' AND display_name = '${n}'`)[0];
  const coins = (n) => d1(state, `SELECT COALESCE(SUM(count), 0) AS n FROM player_items WHERE game_id = '${gid}' AND player_id = '${pid(n)}' AND entry_id = 'I3'`)[0].n;
  const rows = () => d1(state, `SELECT id, entry_id, x, y, w, gone_day FROM structures WHERE game_id = '${gid}' ORDER BY id`);
  const lines = (kind) => d1(state, `SELECT text, day, phase FROM events WHERE game_id = '${gid}' AND kind = '${kind}' ORDER BY id`);
  const mv = (c, x, y) => c.post("/granted/api/action", { kind: "move", x, y, z: 0 });
  const cron = async () => { const r = await fetch(`${A}/__scheduled?cron=*/5+*+*+*+*`, { signal: AbortSignal.timeout(30000) }); await r.text(); return r.status; };
  const tiles = new Set(d1(state, `SELECT x, y FROM tiles WHERE game_id = '${gid}' AND z = 0`).map((t) => t.x + "," + t.y));
  // Two rows of four charted tiles: [player][chest x2][player] in each, and one more tile for the Mirage.
  const run = (y) => { for (let x0 = -6; x0 <= 6; x0++) if ([0, 1, 2, 3].every((d) => tiles.has(`${x0 + d},${y}`))) return x0; return null; };
  const ys = [...new Set([...tiles].map((k) => Number(k.split(",")[1])))].filter((y) => run(y) !== null).slice(0, 2);
  check("the board has two rows of four charted tiles to lay the scene on", ys.length === 2, J([...tiles]));
  const [y1, y2] = ys, x1 = run(y1), x2 = run(y2);
  const free = [...tiles].map((k) => k.split(",").map(Number)).find(([x, y]) => !ys.includes(y));
  d1(state, [
    `INSERT INTO structures (game_id, entry_id, x, y, z, w, h, placed_day) VALUES ('${gid}', 'S1', ${x1 + 1}, ${y1}, 0, 2, 1, 1)`,
    `INSERT INTO structures (game_id, entry_id, x, y, z, w, h, placed_day) VALUES ('${gid}', 'S1', ${x2 + 1}, ${y2}, 0, 2, 1, 1)`,
    `INSERT INTO structures (game_id, entry_id, x, y, z, w, h, placed_day) VALUES ('${gid}', 'S2', ${free[0]}, ${free[1]}, 0, 1, 1, 1)`,
  ].join("; "));
  put("Ana", x1, y1); put("Bo", x1 + 3, y1); put("Cy", x2, y2); put("Dee", x2 + 3, y2);
  const boardStructures = async () => (await ana.get("/granted/api/board")).data.structures.map((o) => o.id);
  const [c1, c2, mir] = rows().map((r) => r.id);
  check("before: api/board lists the two chests and the Mirage", J(await boardStructures()) === J([c1, c2, mir]), J(await boardStructures()));

  console.log("the first to step onto the chest takes it");
  const m1 = await mv(ana, x1 + 1, y1);
  check("Ana steps onto the chest (its first tile): 200, she holds 2 Gold coins", m1.status === 200 && coins("Ana") === 2, m1.text);
  check("the chest is gone (gone_day 1); the other chest and the Mirage are not", J(rows().map((r) => [r.id, r.gone_day])) === J([[c1, 1], [c2, null], [mir, null]]), J(rows()));
  const h = lines("structure_removed");
  check("History has one line, 'Treasure Chest on <tile> is gone.', on day 1; then the grant line", h.length === 1 && /^Treasure Chest on .+ is gone\.$/.test(h[0].text) && h[0].day === 1 && h[0].phase === "day" && /got 2 of Gold coins \(I3\)/.test(lines("item_granted").at(-1).text), J([h, lines("item_granted")]));
  check("api/board no longer lists the chest", J(await boardStructures()) === J([c2, mir]), J(await boardStructures()));
  const m2 = await mv(bo, x1 + 2, y1);
  check("Bo steps onto the chest's other tile: the move lands (a structure blocks nothing) and he gets nothing, no second line", m2.status === 200 && at("Bo").x === x1 + 2 && coins("Bo") === 0 && lines("structure_removed").length === 1, m2.text);

  console.log("two players reach one chest at the same moment");
  const [r3, r4] = await Promise.all([mv(cy, x2 + 1, y2), mv(dee, x2 + 2, y2)]);
  const landed = [r3, r4].filter((r) => r.status === 200).length;
  check("exactly one chest, exactly one removal line and exactly 2 coins in total, however the two requests interleave (the loser lands with nothing, or is refused 409 and stays put)",
    coins("Cy") + coins("Dee") === 2 && lines("structure_removed").length === 2 && rows().find((r) => r.id === c2).gone_day === 1 && landed >= 1 && [r3, r4].every((r) => r.status === 200 || r.status === 409),
    J([r3.status, r4.status, coins("Cy"), coins("Dee"), lines("structure_removed").length]));
  check("a move refused by the guard leaves the player where they were and writes nothing of its own", [[r3, "Cy", x2], [r4, "Dee", x2 + 3]].every(([r, n, x0]) => r.status === 200 || (at(n).x === x0 && coins(n) === 0)));

  console.log("the night removes the Mirage");
  setClock("2026-03-09T07:00:05.000Z");
  await cron();
  const m = rows().find((r) => r.id === mir);
  check("the Mirage is gone (gone_day 1) and the chest rows are unchanged", m.gone_day === 1 && rows().find((r) => r.id === c1).gone_day === 1, J(rows()));
  const n = lines("structure_removed").at(-1);
  check("its History line is a night line, 'Mirage on <tile> is gone.'", /^Mirage on .+ is gone\.$/.test(n.text) && n.phase === "night" && n.day === 1, J(n));
  check("api/board lists no structure", J(await boardStructures()) === J([]), J(await boardStructures()));
  // Placed and removed in ONE night (rule 708.3 places a second Mirage while one stands, 709.2 takes every Mirage away): no row is kept, and History tells both, in order.
  const night = d1(state, `SELECT kind, text FROM events WHERE game_id = '${gid}' AND phase = 'night' AND day = 1 AND kind IN ('placed', 'structure_removed') ORDER BY night_seq, id`);
  const placedAt = /^Mirage was placed at (.+)\.$/.exec(night.find((e) => e.kind === "placed")?.text ?? "")?.[1];
  check("a Mirage placed and taken away in the same night leaves both History lines, the placing first: 'Mirage was placed at <tile>.' then 'Mirage on <tile> is gone.'",
    !!placedAt && night.filter((e) => e.kind === "placed").length === 1 && night.findIndex((e) => e.kind === "placed") < night.findIndex((e) => e.text === `Mirage on ${placedAt} is gone.`), J(night));
  check("and it never got a row: the structures table still holds the three that were laid", rows().length === 3, J(rows()));
  await cron();
  check("a second cron changes nothing: still four removal lines and one placing", lines("structure_removed").length === 4 && lines("placed").length === 1);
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
