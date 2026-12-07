// A structure can be placed in one of its entry's saved drawings (capability `structures`: the `variant` option of the `place` effect, ctx.catalog[i].drawings, ctx.structures[i].variant;
// migration 0042; Rickshaw rules 529, 530, the Era Dice). Two parts. 1: the engine in plain node (validation, the op, the night's own ctx, no variant = as before). 2: a real `wrangler dev` on a
// throwaway LOCAL D1 with the fixture game `drawn` (rule 712, a TEST FIXTURE: each night a Shade is placed under the first living player in a random one of its 3 saved drawings; RNG_SEED fixed:0.5 -> variant 1):
// the row keeps the variant, /api/board draws that drawing (art and cut address), a variant past the drawings wraps, a NULL variant shows the default. Run: node tests/structure-variant.mjs
import { readFileSync } from "node:fs";
import { assembleRules, effects, makeContext, makeTiles } from "../src/engine/hooks.js";
import { applyBoard, createBoard, runNight } from "../src/engine/board-night.js";
import { getSettings } from "../src/lib/settings.js";
import { islandCoords } from "../src/lib/geometry.js";
import { ROOT, client, createGame, d1, freePort, join, migrate, newState, startRulesStub, startServer } from "./lib.mjs";

let pass = 0, fail = 0;
const check = (name, ok, detail = "") => { if (ok) { pass++; console.log(`  ok    ${name}`); } else { fail++; console.log(`  FAIL  ${name}${detail ? "  -> " + detail : ""}`); } };
const J = JSON.stringify;
const t = (x, y, z = 0) => ({ x, y, z });
const KEY = (c) => c.repeat(64);

console.log("the engine: place with a variant");
{
  const catalog = [{ id: "S1", kind: "structure", name: "Dice", attrs: { size: { w: 1, h: 1 } }, drawings: 3 }, { id: "S2", kind: "structure", name: "Hut", attrs: { size: { w: 1, h: 1 } } }];
  const grid = makeTiles(islandCoords(8, 8).map(([x, y]) => ({ x, y, z: 0 })));
  const P = (ref, x, y) => ({ ref, color: "teal", x, y, z: 0, hearts: 3, state: "living", deadDay: null });
  const v = effects.place("S1", t(2, 2), { variant: 2 });
  check("effects.place carries the variant; without one the effect is exactly as before", v.variant === 2 && J(effects.place("S1", t(2, 2))) === J({ type: "place", entry: "S1", tile: t(2, 2) }), J(v));
  const runWith = (variant) => {
    let seen = null;
    const a = { rule: 610, night: () => [effects.place("S1", t(2, 2), { variant })] };
    const b = { rule: 611, night: (ctx) => { seen = ctx; return []; } };
    const rules = assembleRules([{ rule: 107, applyOrder: (_c, p) => p }, { rule: 505, spawnTile: () => null }, a, b]);
    const base = { day: 4, now: "x", settings: getSettings({}), catalog, tiles: grid, rng: () => 0 };
    const ctx0 = makeContext({ ...base, players: [P("a", 0, 0)], creatures: [] });
    const board = createBoard({ n: 4, tiles: grid, catalog: ctx0.catalog, nextId: 1, players: [P("a", 0, 0)], creatures: [] });
    try { runNight(rules, board, { ctx: ctx0, base, info: { applied: [] } }); } catch (e) { return { threw: e.message }; }
    return { seen, res: board.result() };
  };
  const ok = runWith(2);
  check("ctx.catalog carries drawings (3 for S1, 0 for an entry that has none)", makeContext({ day: 1, now: "x", settings: getSettings({}), catalog, tiles: grid, players: [], creatures: [], rng: () => 0 }).catalog.map((e) => e.drawings).join() === "3,0");
  check("a raw catalog.json entry (art.saved, no drawings: what makeCtx and the proposal check pass) counts its saved drawings", makeContext({ day: 1, now: "x", settings: getSettings({}), catalog: [{ id: "S1", kind: "structure", name: "Dice", attrs: {}, art: { saved: [{ key: "a" }, { key: "b" }], default: "a" } }], tiles: grid, players: [], creatures: [], rng: () => 0 }).catalog[0].drawings === 2);
  check("a later rule sees the structure with its variant (2) in ctx.structures", ok.seen?.structures.length === 1 && ok.seen.structures[0].variant === 2, J(ok.seen?.structures));
  check("the place op carries the variant for the host to write", ok.res?.ops.filter((o) => o.op === "place").map((o) => o.variant).join() === "2", J(ok.res?.ops));
  const none = runWith(undefined);
  check("a place with no variant: ctx.structures[i].variant is null and the op has none", none.seen?.structures[0].variant === null && !("variant" in (none.res.ops.find((o) => o.op === "place") ?? {})), J(none.seen?.structures));
  for (const variant of [-1, 20, 1.5, "1", null, NaN]) check(`variant ${typeof variant === "number" ? String(variant) : J(variant)} is refused (the night's own isolation, never a held night)`, !!runWith(variant).threw, J(runWith(variant)).slice(0, 200));
  check("variant 0 and 19 are accepted", !runWith(0).threw && !runWith(19).threw);
  const same = applyBoard({ n: 4, effects: [effects.place("S1", t(2, 2), { variant: 1 })], tiles: grid, catalog, nextId: 1, players: [P("a", 0, 0)], creatures: [] });
  check("applyBoard (the moderator's replay) keeps the variant", same.ops.find((o) => o.op === "place")?.variant === 1 && same.structures[0].variant === 1, J(same.structures));
}

console.log("the Worker: a night places a variant, the board draws it");
const state = newState();
let srv, stub;
try {
  migrate(state);
  stub = await startRulesStub(await freePort(), { "/busterbenson/drawn/main/RULES.md": readFileSync(ROOT + "/tests/fixtures/games/drawn/RULES.md", "utf8") });
  const g = await createGame(state, { slug: "drawn", name: "Drawn", max: 6, rulesBase: stub.base, repo: "busterbenson/drawn" });
  d1(state, "CREATE TABLE IF NOT EXISTS dev_controls (key TEXT PRIMARY KEY, value TEXT)");
  const setClock = (iso) => d1(state, `INSERT INTO dev_controls (key, value) VALUES ('clock', '${iso}') ON CONFLICT (key) DO UPDATE SET value = excluded.value`);
  setClock("2026-03-08T19:00:00.000Z");
  const port = await freePort();
  srv = await startServer(state, port, ["DEV_MODE=1", `SITE_URL=http://127.0.0.1:${port}`, `RULES_BASE_URL=${stub.base}`, "RNG_SEED=fixed:0.5"]);
  const A = srv.base;
  const gid = d1(state, "SELECT id FROM games WHERE slug = 'drawn'")[0].id;
  const ana = await join(A, "drawn", g.code, { email: "ana@example.com", name: "Ana", color: "teal" });
  await join(A, "drawn", g.code, { email: "bo@example.com", name: "Bo", color: "cobalt" });
  await join(A, "drawn", g.code, { email: "cy@example.com", name: "Cy", color: "jade" });
  await join(A, "drawn", g.code, { email: "dee@example.com", name: "Dee", color: "vermilion" });
  d1(state, `UPDATE games SET status = 'playing' WHERE id = '${gid}'`);
  await client(A).get("/drawn/api/day");   // opens day 1
  const cron = async () => { const r = await fetch(`${A}/__scheduled?cron=*/5+*+*+*+*`, { signal: AbortSignal.timeout(30000) }); await r.text(); return r.status; };
  const board = async () => (await ana.get("/drawn/api/board")).data;
  const colsOf = d1(state, "PRAGMA table_info(structures)").map((c) => c.name);
  check("the migration added structures.variant", colsOf.includes("variant"), J(colsOf));

  console.log("the night");
  d1(state, `UPDATE players SET x = 0, y = 0, z = 0 WHERE game_id = '${gid}' AND display_name = 'Ana'`);
  setClock("2026-03-09T07:00:05.000Z");
  await cron();
  const rows = d1(state, `SELECT entry_id, variant, gone_day FROM structures WHERE game_id = '${gid}'`);
  check("the Shade was placed with variant 1 (fixed:0.5 over 3 drawings)", rows.length === 1 && rows[0].entry_id === "S1" && rows[0].variant === 1 && rows[0].gone_day === null, J(rows));
  const b1 = await board();
  check("api/board draws it in the second saved drawing and lists its variant", b1.structures.length === 1 && b1.structures[0].variant === 1 && b1.structures[0].art === `/drawn/art/${KEY("b")}`, J(b1.structures));

  console.log("how the board reads a variant");
  const put = (v) => { d1(state, `DELETE FROM structures WHERE game_id = '${gid}'; INSERT INTO structures (game_id, entry_id, x, y, z, w, h, variant, placed_day) VALUES ('${gid}', 'S1', 3, 3, 0, 1, 1, ${v}, 1)`); };
  const draws = async (v) => { put(v); const s = (await board()).structures[0]; return [s.variant, s.art]; };
  check("variant 0 draws the first drawing, 2 the third", J(await draws(0)) === J([0, `/drawn/art/${KEY("a")}`]) && J(await draws(2)) === J([2, `/drawn/art/${KEY("c")}`]));
  check("a variant past the drawings wraps (19 over 3 drawings is the second; 5 is the third)", J(await draws(19)) === J([19, `/drawn/art/${KEY("b")}`]) && J(await draws(5)) === J([5, `/drawn/art/${KEY("c")}`]));
  check("NULL (every structure placed before this) draws the entry's default drawing and lists variant null", J(await draws("NULL")) === J([null, `/drawn/art/${KEY("a")}`]));
  d1(state, `UPDATE structures SET variant = 1 WHERE game_id = '${gid}'`);
  check("an UPDATE of the column works, and a day's board still loads", (await board()).structures[0].variant === 1);
  const refused = (() => { try { d1(state, `UPDATE structures SET variant = 20 WHERE game_id = '${gid}'`); return false; } catch { return true; } })();
  check("the column refuses a variant of 20", refused);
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
