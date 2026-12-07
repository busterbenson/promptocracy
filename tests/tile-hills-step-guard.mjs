// Two engine powers for Rickshaw's W23 Grassy Hill (capabilities `tile-hills` and `step-guard`; migration 0041): the pure parts, the migration on a database with data is tests/tile-hills-migration.mjs, then a
// real `wrangler dev` on a throwaway LOCAL D1 with the fixture game `hilled`. Its rule 523 (a TEST FIXTURE, not a rule of any real game): a move charts the tiles it newly reaches with 2 hills each; a creature
// can step onto a tile only if its hills are at most 1 above or below the tile it steps from. Nights are run by the scheduled cron on a stepped clock. Run: node tests/tile-hills-step-guard.mjs
import { readFileSync } from "node:fs";
import { ROOT, client, createGame, d1, freePort, join, migrate, newState, startRulesStub, startServer } from "./lib.mjs";
import { effects, validateEffect, makeContext, makeTiles, assembleRules, defineRule, refuse, RuleError, HOOKS, MAX_HILLS } from "../src/engine/hooks.js";
import { createBoard } from "../src/engine/board-night.js";

let pass = 0, fail = 0;
const check = (name, ok, detail = "") => { if (ok) { pass++; console.log(`  ok    ${name}`); } else { fail++; console.log(`  FAIL  ${name}${detail ? "  -> " + detail : ""}`); } };
const J = JSON.stringify;
const throws = (f) => { try { f(); return null; } catch (e) { return e; } };

console.log("tile hills: the pure parts");
check("a chart effect's tile takes hills, a whole number from 0 to 20; anything else is refused by validation", validateEffect(effects.chart([{ x: 1, y: 1, hills: 0 }, { x: 2, y: 1, hills: MAX_HILLS }])) === null
  && [-1, 21, 1.5, "2", null].every((h) => validateEffect({ type: "chart", tiles: [{ x: 1, y: 1, z: 0, hills: h }] }) !== null) && validateEffect(effects.chart([{ x: 1, y: 1 }])) === null, J(effects.chart([{ x: 1, y: 1, hills: 3 }])));
check("effects.chart keeps hills and entry on the tile; a tile with neither carries neither; a null count (a neighbour's, read from ctx.tiles) is left off, so a rule can copy it", J(effects.chart([{ x: 1, y: 1, entry: "T4", hills: 2 }, { x: 2, y: 1 }, { x: 3, y: 1, hills: null }]).tiles) === J([{ x: 1, y: 1, z: 0, entry: "T4", hills: 2 }, { x: 2, y: 1, z: 0 }, { x: 3, y: 1, z: 0 }]));
const tiles = makeTiles([{ x: 0, y: 0, z: 0, entry: "T4", hills: 3 }, { x: 1, y: 0, z: 0, entry: null }, { x: 2, y: 0, z: 0, hills: 0 }, { x: 3, y: 0, z: 0, hills: "x" }]);
check("ctx.tiles.get and list carry hills: the whole number, null where the game has no count (or a bad value)", tiles.get(0, 0).hills === 3 && tiles.get(1, 0).hills === null && tiles.get(2, 0).hills === 0 && tiles.get(3, 0).hills === null && tiles.list().map((t) => t.hills).join() === "3,,0,", J(tiles.list()));

console.log("step guard: the pure parts");
const basics = [defineRule({ rule: 505, spawnTile: (c, cand) => cand[0] ?? null }), defineRule({ rule: 107, applyOrder: (c, p) => p })];
const refuseDeep = defineRule({ rule: 526, stepAllowed: (ctx, c, to) => (Math.abs((ctx.tiles.get(to.x, to.y, to.z)?.hills ?? 0) - (ctx.tiles.get(c.x, c.y, c.z)?.hills ?? 0)) > 1 ? refuse("Too steep (526.1).", 409) : null) });
const never = defineRule({ rule: 527, stepAllowed: () => undefined });
const hilly = makeTiles([{ x: 0, y: 0, z: 0, hills: 0 }, { x: 1, y: 0, z: 0, hills: 1 }, { x: 2, y: 0, z: 0, hills: 3 }]);
const cr = { id: 7, entry: "C1", x: 0, y: 0, z: 0, hearts: null, resting: false };
const cx = (mods, o = {}) => makeContext({ day: 1, now: "2026-01-01T00:00:00.000Z", settings: {}, players: [], creatures: [cr], tiles: hilly, biteRules: mods, ...o });
check("stepAllowed is a wired veto hook", HOOKS.stepAllowed?.wired === true && HOOKS.stepAllowed.mode === "veto");
check("stepAllowed: the first refusal in rule order wins and names its rule; undefined and null say yes; no module means yes", J(assembleRules([...basics, never, refuseDeep]).stepAllowed(cx([]), cr, { x: 2, y: 0, z: 0 })) === J({ error: "Too steep (526.1).", status: 409, rule: 526 })
  && assembleRules([...basics, never, refuseDeep]).stepAllowed(cx([]), cr, { x: 1, y: 0, z: 0 }) === null && assembleRules(basics).stepAllowed(cx([]), cr, { x: 2, y: 0, z: 0 }) === null);
check("ctx.mayStep(creature, to) is false when a rule refuses, true otherwise; a creature may be given by id; an unknown creature or a bad tile is false", cx([refuseDeep]).mayStep(cr, { x: 2, y: 0, z: 0 }) === false && cx([refuseDeep]).mayStep(7, { x: 1, y: 0 }) === true
  && cx([]).mayStep(cr, { x: 2, y: 0, z: 0 }) === true && cx([refuseDeep]).mayStep(99, { x: 1, y: 0 }) === false && cx([refuseDeep]).mayStep(cr, null) === false);
check("a malformed answer is a RuleError naming the rule, never a quiet pass", throws(() => assembleRules([...basics, defineRule({ rule: 528, stepAllowed: () => ({ nope: 1 }) })]).stepAllowed(cx([]), cr, { x: 1, y: 0, z: 0 })) instanceof RuleError);

console.log("step guard: the night's board");
const grid = makeTiles([-1, 0, 1, 2, 3].flatMap((x) => [-1, 0, 1].map((y) => ({ x, y, z: 0 }))));
const boardWith = (stepGuard) => createBoard({ n: 2, tiles: grid, catalog: [], nextId: 10, stepGuard, players: [{ ref: "a", x: -1, y: -1, z: 0, hearts: 3, state: "living" }], creatures: [{ id: 1, entry: "C1", x: 0, y: 0, z: 0, hearts: null, resting: false, restsNight: null }, { id: 2, entry: "C1", x: 3, y: 1, z: 0, hearts: null, resting: false, restsNight: null }] });
const asked = [];
const guard = (c, to, snap) => { asked.push([c.id, to.x, snap.creatures.find((k) => k.id === c.id).x]); return to.x === 1 ? { rule: 526, error: "Too steep (526.1)" } : null; };
{
  const b = boardWith(guard);
  b.apply([{ type: "step", creature: 1, to: { x: 1, y: 0, z: 0 } }, { type: "step", creature: 1, to: { x: 2, y: 0, z: 0 } }, { type: "step", creature: 2, to: { x: 2, y: 1, z: 0 } }]);
  const r = b.result();
  check("a refused step is skipped and logged as step_refused with the rule and its reason; the creature stays; its later steps tonight are skipped too; another creature's step lands",
    r.ops.filter((o) => o.op === "step_refused").length === 2 && J(r.ops[0]) === J({ op: "step_refused", id: 1, entry: "C1", x: 1, y: 0, z: 0, why: "Too steep (526.1)", rule: 526, refused: true }) && r.ops[1].why === "an earlier step was refused"
    && r.creatures.find((c) => c.id === 1).x === 0 && r.creatures.find((c) => c.id === 2).x === 2 && r.ops.filter((o) => o.op === "step").length === 1, J(r.ops));
  check("the guard is asked once per step that reaches it, with the creature as it stands and the board as it is now (a step after an earlier landed step sees it)", J(asked) === J([[1, 1, 0], [2, 2, 3]]), J(asked));
}
{
  const b = boardWith(() => { throw Object.assign(new Error("boom"), { rule: 530 }); });
  const e = throws(() => b.apply([{ type: "step", creature: 1, to: { x: 1, y: 0, z: 0 } }]));
  check("a guard that throws is NOT a refusal: the error propagates (the night's rule isolation skips the stepping rule, 107.6) and the board is left as it was, nothing logged, the creature unmoved", e?.message === "boom" && b.result().ops.length === 0 && b.result().creatures.find((c) => c.id === 1).x === 0, J([e?.message, b.result().ops]));
  const plain = createBoard({ n: 2, tiles: grid, catalog: [], nextId: 10, players: [], creatures: [{ id: 1, entry: "C1", x: 0, y: 0, z: 0, hearts: null, resting: false, restsNight: null }] });
  plain.apply([{ type: "step", creature: 1, to: { x: 1, y: 0, z: 0 } }]);
  check("with no guard (a game with no stepAllowed rule) every step goes through as before", plain.result().ops[0].op === "step" && plain.result().creatures[0].x === 1);
}

console.log("the server path");
const state = newState();
let srv, stub;
try {
  migrate(state);
  stub = await startRulesStub(await freePort(), { "/busterbenson/hilled/main/RULES.md": readFileSync(ROOT + "/tests/fixtures/games/hilled/RULES.md", "utf8") });
  const g = await createGame(state, { slug: "hilled", name: "Hilled", max: 4, rulesBase: stub.base, repo: "busterbenson/hilled" });
  d1(state, "CREATE TABLE IF NOT EXISTS dev_controls (key TEXT PRIMARY KEY, value TEXT)");
  const setClock = (iso) => d1(state, `INSERT INTO dev_controls (key, value) VALUES ('clock', '${iso}') ON CONFLICT (key) DO UPDATE SET value = excluded.value`);
  setClock("2026-03-08T19:00:00.000Z");
  srv = await startServer(state, await freePort(), ["DEV_MODE=1", "SITE_URL=http://hilled.test", `RULES_BASE_URL=${stub.base}`, "RNG_SEED=tile-hills-test"]);
  const A = srv.base;
  const ana = await join(A, "hilled", g.code, { email: "ana@example.com", name: "Ana", color: "teal" });
  const gid = d1(state, "SELECT id FROM games WHERE slug = 'hilled'")[0].id;
  const cron = async () => { const r = await fetch(`${A}/__scheduled?cron=*/5+*+*+*+*`, { signal: AbortSignal.timeout(30000) }); await r.text(); };
  const events = (kind) => d1(state, `SELECT text, args FROM events WHERE game_id = '${gid}' AND kind = '${kind}' ORDER BY id`);
  d1(state, `UPDATE games SET status = 'playing' WHERE id = '${gid}'`);
  setClock("2026-03-08T19:00:00.000Z");
  await client(A).get("/hilled/api/day");   // opens day 1 at 19:00, which ends at the next 07:00
  d1(state, `UPDATE players SET x = 2, y = 0, z = 0 WHERE game_id = '${gid}'`);
  const before = d1(state, `SELECT COUNT(*) AS n FROM tiles WHERE game_id = '${gid}'`)[0].n;

  console.log("a move charts new tiles with hills");
  const mv = await ana.post("/hilled/api/action", { kind: "move", x: 3, y: 0, z: 0 });
  check("the move landed", mv.status === 200, J(mv.data ?? mv));
  const after = d1(state, `SELECT x, y, hills FROM tiles WHERE game_id = '${gid}' AND hills IS NOT NULL`);
  const total = d1(state, `SELECT COUNT(*) AS n FROM tiles WHERE game_id = '${gid}'`)[0].n;
  check("the tiles the move newly charted carry 2 hills each; the island's tiles keep none (NULL)", after.length === total - before && after.length > 0 && after.every((t) => t.hills === 2 && t.x > 3) && d1(state, `SELECT COUNT(*) AS n FROM tiles WHERE game_id = '${gid}' AND x <= 3 AND hills IS NOT NULL`)[0].n === 0, J([before, total, after.length]));
  const rep = await client(A).get("/hilled/api/board");
  const bt = rep.data.tiles;
  check("GET /api/board lists hills on every tile (null for a tile with no count, 2 for a new one)", bt.every((t) => "hills" in t) && bt.find((t) => t.x === 4 && t.y === 0)?.hills === 2 && bt.find((t) => t.x === 0 && t.y === 0)?.hills === null, J(bt.find((t) => t.x === 4)));
  d1(state, `UPDATE tiles SET hills = 2 WHERE game_id = '${gid}' AND x = 4 AND y = 0`);
  await ana.post("/hilled/api/action", { kind: "move", x: 3, y: 0, z: 0 });
  check("charting a charted tile again does not change its hills", d1(state, `SELECT hills FROM tiles WHERE game_id = '${gid}' AND x = 4 AND y = 0`)[0].hills === 2);

  console.log("night 1: a creature's step onto a tile 2 hills above its own is refused by the rule");
  // The player stands on -1,0; a hostile Blob stands on 3,0 and would step west to 2,0 (one step closer, far from a bite either way). The tiles at x = 2 have 3 hills, the Blob's tile none.
  // This fixture's rule 602 does not ask ctx.mayStep, so its step is planned and the board's own check is what refuses it.
  d1(state, `UPDATE players SET x = -1, y = 0, z = 0 WHERE game_id = '${gid}'`);
  d1(state, `UPDATE creatures SET gone_day = 0 WHERE game_id = '${gid}' AND gone_day IS NULL`);
  const mine = d1(state, `INSERT INTO creatures (game_id, entry_id, x, y, z, hearts, appeared_day) VALUES ('${gid}', 'C1', 3, 0, 0, NULL, 1) RETURNING id`)[0].id;
  d1(state, `UPDATE tiles SET hills = 3 WHERE game_id = '${gid}' AND x = 2 AND y IN (-1, 0, 1)`);
  const cAt = () => d1(state, `SELECT x, y FROM creatures WHERE game_id = '${gid}' AND id = ${mine}`)[0];
  setClock("2026-03-09T07:00:05.000Z");
  await cron();
  const ref = events("step_refused").filter((e) => JSON.parse(e.args).creature === mine);
  check("the Blob stayed on 3,0 and History says why, naming the rule", cAt().x === 3 && ref.length === 1 && /stayed where it was: That hill is more than 1 higher or lower than the tile it steps from \(523\.1\)\.$/.test(ref[0].text) && JSON.parse(ref[0].args).rule === 523, J([cAt(), ref]));

  console.log("night 2: the same step with no hills in the way goes through");
  d1(state, `UPDATE tiles SET hills = NULL WHERE game_id = '${gid}' AND x = 2`);
  d1(state, `UPDATE creatures SET gone_day = 0 WHERE game_id = '${gid}' AND gone_day IS NULL AND id <> ${mine}`);
  setClock("2026-03-10T07:00:05.000Z");
  await cron();
  check("the Blob stepped to x = 2 and no new step was refused", cAt().x === 2 && events("step_refused").filter((e) => JSON.parse(e.args).creature === mine).length === 1, J([cAt(), events("step_refused").map((e) => e.text)]));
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
