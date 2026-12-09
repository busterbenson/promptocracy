// Charted tiles that are catalog entries (rules 501, 504.1, 701.1; migration 0026). Part 1 runs the real host code (src/engine/host.ts, src/lib/board.ts)
// on SQLite (node:sqlite, the real migrations): a chart effect's entry is written once, a charted tile keeps its entry, a bad entry is a RuleError, the
// island and joins stay blank. Part 2 is a real `wrangler dev` on a throwaway local D1 and the fixture game `tiled` (rule 504 gives each new tile a
// random tile entry of the catalog): a real move writes entry_id, and GET /api/board lists entry, name and the drawing's address.
// Run: node tests/tiles.mjs
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { scratchDir } from "./scratch.mjs";
import { tmpdir } from "node:os";
import { join as pjoin } from "node:path";
import { build } from "esbuild";
import { ROOT, client, createGame, d1, freePort, join, migrate, newState, startPlaying, startRulesStub, startServer } from "./lib.mjs";

let pass = 0, fail = 0;
const check = (name, ok, detail = "") => { if (ok) { pass++; console.log(`  ok    ${name}`); } else { fail++; console.log(`  FAIL  ${name}${detail ? "  -> " + detail : ""}`); } };
const J = JSON.stringify;

// ---------------------------------------------------------------- part 1: the host and board code on SQLite
console.log("host and board code");
const dir = scratchDir("tiles-");
const out = pjoin(dir, "host.mjs");
const HOOKS = pjoin(ROOT, "src/engine/hooks.js");
// The host's one heavy import (the generated bundle of every game) is replaced by one game, `fake`, whose rule 504 charts whatever the test sets in globalThis.__CHART.
await build({
  entryPoints: [pjoin(ROOT, "src/engine/host.ts"), pjoin(ROOT, "src/lib/board.ts")], bundle: true, platform: "node", format: "esm", outdir: dir, entryNames: "[name]", outExtension: { ".js": ".mjs" }, logLevel: "silent", splitting: true,
  plugins: [{ name: "games", setup(b) {
    b.onResolve({ filter: /generated\/games$/ }, () => ({ path: "games", namespace: "stub" }));
    b.onLoad({ filter: /.*/, namespace: "stub" }, () => ({ loader: "js", resolveDir: ROOT, contents: `
      import { defineRule, effects } from ${J(HOOKS)};
      const modules = [
        defineRule({ rule: 107, applyOrder: (c, p) => p }), defineRule({ rule: 505, spawnTile: (c, cand) => cand[0] ?? null }),
        defineRule({ rule: 504, afterAction: () => globalThis.__EFFECTS ?? [effects.chart(globalThis.__CHART)] }),
        // Two later rules that chart too (the shape of Rickshaw's 522 and 524): listed highest first, so the order that counts is the rule number, not the list.
        defineRule({ rule: 530, afterAction: () => (globalThis.__LATEST ? [effects.chart(globalThis.__LATEST)] : []) }), defineRule({ rule: 522, afterAction: () => (globalThis.__LATER ? [effects.chart(globalThis.__LATER)] : []) })];
      const catalog = [{ id: "T1", name: "Grass", kind: "tile" }, { id: "T2", name: "Bog", kind: "tile" }, { id: "C1", name: "Blob", kind: "creature" }];
      export const GAMES = { fake: { slug: "fake", rulesMd: "", settings: {}, modules, catalog } };
      export const STARTER = { rulesMd: "", settings: {}, modules: [], catalog: [] };` }));
  } }],
});
const host = await import(pjoin(dir, "host.mjs"));
const board = await import(pjoin(dir, "board.mjs"));

/** A D1 stand-in on a SQLite with the real migrations: prepare(sql).bind(...) is a statement, run by exec / batch. */
function world() {
  const db = new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys = OFF; CREATE TABLE games (id TEXT PRIMARY KEY);");
  db.exec(readFileSync(pjoin(ROOT, "migrations/0002_island_board.sql"), "utf8").match(/CREATE TABLE tiles \([\s\S]*?\n\);/)[0]);   // the real tiles table
  db.exec(readFileSync(pjoin(ROOT, "migrations/0026_tile_entries.sql"), "utf8"));
  db.exec(readFileSync(pjoin(ROOT, "migrations/0041_tile_hills.sql"), "utf8"));   // tiles.hills (W23): the chart insert names the column
  const stmt = (sql, a = []) => ({ sql, a, run: () => db.prepare(sql).run(...a), all: async () => ({ results: db.prepare(sql).all(...a) }), first: async () => db.prepare(sql).get(...a) });
  const env = { DB: { prepare: (sql) => ({ bind: (...a) => stmt(sql, a), ...stmt(sql) }), batch: async (list) => { for (const s of list) s.run(); } } };
  const tiles = () => db.prepare("SELECT x, y, z, entry_id FROM tiles ORDER BY x, y, z").all().map((t) => ({ ...t }));
  const withHills = () => db.prepare("SELECT x, y, entry_id, hills FROM tiles ORDER BY x, y, z").all().map((t) => ({ ...t }));
  return { db, env, tiles, withHills, run: (list) => list.forEach((s) => s.run()) };
}
const game = { id: "g1", slug: "fake", settings: "{}" };
const act = (w, tiles) => { globalThis.__CHART = tiles; return host.afterActionStatements(w.env, game, {}, { ref: "a" }, { kind: "move", to: { x: 0, y: 0, z: 0 } }, "2026-11-27T00:00:00.000Z"); };

{
  const w = world();
  w.run(act(w, [{ x: 1, y: 1, z: 0, entry: "T1" }, { x: 2, y: 1, z: 0 }]));
  check("a chart effect with a tile entry writes entry_id; a tile with none stays blank", J(w.tiles()) === J([{ x: 1, y: 1, z: 0, entry_id: "T1" }, { x: 2, y: 1, z: 0, entry_id: null }]), J(w.tiles()));
}
{
  const w = world();
  w.run(act(w, [{ x: 1, y: 1, z: 0, entry: "T1" }]));
  w.run(act(w, [{ x: 1, y: 1, z: 0, entry: "T2" }, { x: 2, y: 2, z: 0, entry: "T2" }]));
  check("charting a charted tile keeps its entry (chart T1, then T2: still T1); a new tile in the same chart gets its own", J(w.tiles().map((t) => t.entry_id)) === J(["T1", "T2"]), J(w.tiles()));
  w.run(act(w, [{ x: 1, y: 1, z: 0 }]));
  check("and charting it blank later does not blank it", w.tiles()[0].entry_id === "T1");
}
// Several rules charting the SAME tile in ONE action: the rule that runs later (the higher rule number, sequence mode) decides the new tile, entry and hills, before anything is written.
// A tile charted on an earlier action is never charted again. Rules 504, 522 and 530 here; 504 comes first.
const actMany = (w, first, later = null, latest = null) => { globalThis.__LATER = later; globalThis.__LATEST = latest; try { w.run(act(w, first)); } finally { globalThis.__LATER = null; globalThis.__LATEST = null; } };
{
  const w = world();
  actMany(w, [{ x: 1, y: 1, z: 0, entry: "T1", hills: 1 }], [{ x: 1, y: 1, z: 0, entry: "T2", hills: 3 }]);
  check("two rules chart one tile in one action: the later rule's entry AND hills are written, not the earlier's", J(w.withHills()) === J([{ x: 1, y: 1, entry_id: "T2", hills: 3 }]), J(w.withHills()));
}
{
  const w = world();
  actMany(w, [{ x: 1, y: 1, z: 0, entry: "T1", hills: 1 }], [{ x: 1, y: 1, z: 0, entry: "T2", hills: 3 }], [{ x: 1, y: 1, z: 0, entry: "T1" }]);
  check("three rules: the last one wins whole; a later pick with no hills clears an earlier pick's hills", J(w.withHills()) === J([{ x: 1, y: 1, entry_id: "T1", hills: null }]), J(w.withHills()));
}
{
  const w = world();
  actMany(w, [{ x: 1, y: 1, z: 0, entry: "T1" }, { x: 2, y: 2, z: 0, entry: "T1" }], [{ x: 2, y: 2, z: 0, entry: "T2", hills: 2 }, { x: 3, y: 3, z: 0, entry: "T2" }]);
  check("a tile only the earlier rule charted still lands, and so does one only the later rule charted", J(w.withHills()) === J([{ x: 1, y: 1, entry_id: "T1", hills: null }, { x: 2, y: 2, entry_id: "T2", hills: 2 }, { x: 3, y: 3, entry_id: "T2", hills: null }]), J(w.withHills()));
}
{
  const w = world();
  actMany(w, [{ x: 1, y: 1, z: 0, entry: "T1", hills: 2 }]);
  actMany(w, [{ x: 1, y: 1, z: 0, entry: "T1" }], [{ x: 1, y: 1, z: 0, entry: "T2", hills: 5 }], [{ x: 1, y: 1, z: 0, entry: "T2", hills: 6 }, { x: 4, y: 4, z: 0, entry: "T2", hills: 6 }]);
  check("a tile charted on an earlier action is never charted again, whoever charts it later (entry and hills kept); a new tile of that action lands", J(w.withHills()) === J([{ x: 1, y: 1, entry_id: "T1", hills: 2 }, { x: 4, y: 4, entry_id: "T2", hills: 6 }]), J(w.withHills()));
}
{
  const w = world();
  actMany(w, [{ x: 1, y: 1, z: 0, entry: "T1", hills: 1 }], [{ x: 1, y: 1, z: 0 }]);
  check("a later chart that names no entry and no hills (a bare chart) does not blank the earlier pick", J(w.withHills()) === J([{ x: 1, y: 1, entry_id: "T1", hills: 1 }]), J(w.withHills()));
}
{
  const w = world();
  actMany(w, [{ x: 1, y: 1, z: 0, entry: "T1", hills: 1 }, { x: 2, y: 2, z: 0, entry: "T2" }], [{ x: 1, y: 1, z: 0, hills: 4 }, { x: 2, y: 2, z: 0, hills: 2 }], [{ x: 3, y: 3, z: 0, hills: 3 }]);
  check("a later chart that names only hills replaces the hills and keeps the entry (it never blanks one); with no earlier chart it charts a blank tile with those hills", J(w.withHills()) === J([{ x: 1, y: 1, entry_id: "T1", hills: 4 }, { x: 2, y: 2, entry_id: "T2", hills: 2 }, { x: 3, y: 3, entry_id: null, hills: 3 }]), J(w.withHills()));
}
{
  const w = world();
  const stmts = (() => { globalThis.__LATER = [{ x: 1, y: 1, z: 0, entry: "T2" }]; try { return act(w, [{ x: 1, y: 1, z: 0, entry: "T1" }, { x: 2, y: 2, z: 0 }]); } finally { globalThis.__LATER = null; } })();
  check("the statements are all real (no placeholder left): one insert per tile named, two tiles, three mentions", stmts.length === 2 && stmts.every((s) => s && typeof s.run === "function"), `${stmts.length}`);
  let err = null; try { actMany(w, [{ x: 5, y: 5, z: 0, entry: "T1" }], [{ x: 5, y: 5, z: 0, entry: "T9" }]); } catch (e) { err = e; }
  check("a later chart that names an entry not in the catalog is still a RuleError, and the earlier chart in the same action wrote nothing", err instanceof host.RuleError && /T9/.test(err.message) && w.tiles().length === 0, String(err));
}
{
  const w = world();
  actMany(w, [{ x: 1, y: 1, z: 0, entry: "T1" }, { x: 1, y: 1, z: 0, entry: "T2" }]);
  check("one chart effect that names a tile twice: the later mention wins", J(w.withHills()) === J([{ x: 1, y: 1, entry_id: "T2", hills: null }]), J(w.withHills()));
}
{
  const w = world();
  actMany(w, [{ x: 1, y: 1, z: 0, entry: "T1" }], [{ x: 1, y: 1, z: 1, entry: "T2" }]);
  check("the same x, y on another level is another tile: both land", J(w.db.prepare("SELECT x, y, z, entry_id FROM tiles ORDER BY z").all().map((t) => ({ ...t }))) === J([{ x: 1, y: 1, z: 0, entry_id: "T1" }, { x: 1, y: 1, z: 1, entry_id: "T2" }]));
}
{
  const w = world();
  const bad = (tiles) => { try { act(w, tiles); return null; } catch (e) { return e; } };
  const notCatalog = bad([{ x: 1, y: 1, z: 0, entry: "T9" }]), notTile = bad([{ x: 1, y: 1, z: 0, entry: "C1" }]);
  check("an entry not in the catalog is a RuleError that names it", notCatalog instanceof host.RuleError && /T9/.test(notCatalog.message) && /not a tile entry/.test(notCatalog.message), String(notCatalog));
  check("an entry that is not kind tile (a creature) is a RuleError", notTile instanceof host.RuleError && /C1/.test(notTile.message), String(notTile));
  check("nothing was charted by either", w.tiles().length === 0);
}
{
  const w = world();
  await board.ensureTiles(w.env, game);
  const t = w.tiles();
  check("the island charts blank: 64 tiles, none with an entry (a join charts through the same call)", t.length === 64 && t.every((x) => x.entry_id === null), `${t.length}`);
  const loaded = await board.loadTiles(w.env, "g1");
  check("loadTiles reads each tile's entry (null for blank)", loaded.length === 64 && loaded.every((x) => x.entry === null));
  w.run(act(w, [{ x: 9, y: 9, z: 0, entry: "T2" }]));
  check("loadTiles returns the entry a chart wrote", (await board.loadTiles(w.env, "g1")).find((x) => x.x === 9)?.entry === "T2");
}

{
  const w = world();
  const after = (kind, list, ctx = {}) => { globalThis.__EFFECTS = list; try { host.afterActionStatements(w.env, game, ctx, { ref: "a" }, { kind, creature: 1, entry: "I1" }, "2026-11-27T00:00:00.000Z"); return null; } catch (e) { return e; } finally { globalThis.__EFFECTS = undefined; } };
  const hurtMove = after("move", [{ type: "hurt", creature: 1, hearts: 1 }]), eatMove = after("move", [{ type: "eat", creature: 1, entry: "I1" }]), hurtGive = after("give_creature", [{ type: "hurt", creature: 1, hearts: 1 }]);
  check("eat after a move is a RuleError (only a give's batch guards holdings); a hurt is allowed after any action kind, so after a move or a give_creature it gets as far as asking for the creature (not on this empty ctx)",
    hurtMove instanceof host.RuleError && /not on the board/.test(hurtMove.message) && eatMove instanceof host.RuleError && /only after give_creature\b.*not after move/.test(eatMove.message) && hurtGive instanceof host.RuleError && /not on the board/.test(hurtGive.message), String(hurtMove) + String(eatMove) + String(hurtGive));
  const other = after("give_creature", [{ type: "hurt", creature: 2, hearts: 1 }], { creatures: [{ id: 1, entry: "C1", hearts: 3, items: {} }, { id: 2, entry: "C1", hearts: 3, items: {} }] });
  const stmtsOf = (kind, list, ctx) => { globalThis.__EFFECTS = list; try { return host.afterActionStatements(w.env, game, ctx, { ref: "a" }, { kind, creature: 1, entry: "I1" }, "2026-11-27T00:00:00.000Z"); } finally { globalThis.__EFFECTS = undefined; } };
  const two = { creatures: [{ id: 1, entry: "C1", hearts: 3, items: {} }, { id: 2, entry: "C1", hearts: 1, items: {} }] };
  const moveHurt = stmtsOf("move", [{ type: "hurt", creature: 2, hearts: 1 }], two), giveHurtOwn = stmtsOf("give_creature", [{ type: "hurt", creature: 1, hearts: 1 }], two);
  check("a hurt after a move carries its own guard: its first statement is the History line that is NULL unless the creature still has the hearts the rules saw (1), then the UPDATE, then the death (3 statements: guard, hearts, gone_day, died line = 4)",
    moveHurt.length === 4 && /CASE WHEN EXISTS \(SELECT 1 FROM creatures[\s\S]*c\.hearts IS \?[\s\S]*ELSE NULL END/.test(moveHurt[0].sql) && J(moveHurt[0].a.slice(0, 2)) === J([2, 1]) && /^UPDATE creatures SET hearts/.test(moveHurt[1].sql), J(moveHurt.map((x) => x.sql.slice(0, 30))));
  check("a hurt of the creature a give names stays unguarded here (the give's own batch guards it): UPDATE first, no CASE", giveHurtOwn.length === 2 && /^UPDATE creatures SET hearts/.test(giveHurtOwn[0].sql) && !/CASE WHEN/.test(giveHurtOwn[1].sql), J(giveHurtOwn.map((x) => x.sql.slice(0, 30))));
  const otherEat = after("give_creature", [{ type: "eat", creature: 2, entry: "I1" }], { creatures: [{ id: 1, entry: "C1", hearts: 3, items: {} }, { id: 2, entry: "C1", hearts: 3, items: { I1: 1 } }] });
  check("eat can name only the creature that was given the item (the give's guard covers only it): another creature is a RuleError; a hurt may name any creature on the board (it carries its own guard)", otherEat instanceof host.RuleError && /only the creature that was given/.test(otherEat.message) && other === null, String(otherEat) + String(other));
}

// ---------------------------------------------------------------- part 2: a real move and the board API
console.log("a real move on the fixture game `tiled`");
const state = newState();
let srv, stub;
try {
  migrate(state);
  stub = await startRulesStub(await freePort(), { "/busterbenson/tiled/main/RULES.md": readFileSync(pjoin(ROOT, "tests/fixtures/games/tiled/RULES.md"), "utf8") });
  const g = await createGame(state, { slug: "tiled", name: "Tiled", max: 2, rulesBase: stub.base, repo: "busterbenson/tiled" });
  srv = await startServer(state, await freePort(), ["DEV_MODE=1", `RULES_BASE_URL=${stub.base}`]);
  const A = srv.base;
  const ana = await join(A, "tiled", g.code, { email: "ana@example.com", name: "Ana", color: "teal" });
  await join(A, "tiled", g.code, { email: "bo@example.com", name: "Bo", color: "cobalt" });
  startPlaying(state, "tiled");
  const gid = d1(state, "SELECT id FROM games WHERE slug = 'tiled'")[0].id;
  const rows = () => d1(state, `SELECT x, y, entry_id FROM tiles WHERE game_id = '${gid}'`);
  d1(state, `UPDATE players SET x = 3, y = 0, z = 0 WHERE game_id = '${gid}' AND display_name = 'Ana'`);
  const before = (await client(A).get("/tiled/api/board")).data;
  check("before any move the island is blank: entry, name and art are null on every tile", before.tiles.length === 64 && before.tiles.every((t) => t.entry === null && t.name === null && t.art === null) && rows().every((r) => r.entry_id === null), J(before.tiles[0]));
  const mv = await ana.post("/tiled/api/action", { kind: "move", x: 3, y: 1, z: 0 });
  check("the move succeeds", mv.status === 200, mv.text);
  const after = rows(), fresh = after.filter((r) => r.y > 3 || r.x > 3);
  check("the move charted new tiles, each a tile entry of the catalog (T1 or T2, never the creature); the island's own tiles stayed blank", fresh.length > 0 && fresh.every((r) => r.entry_id === "T1" || r.entry_id === "T2") && after.filter((r) => r.y <= 3 && r.x <= 3).every((r) => r.entry_id === null), J(after.filter((r) => r.entry_id)));
  const api = (await client(A).get("/tiled/api/board")).data;
  const one = api.tiles.find((t) => t.entry === "T1"), blank = api.tiles.find((t) => t.entry === null);
  d1(state, `INSERT OR REPLACE INTO tiles (game_id, x, y, z, charted_at, entry_id) VALUES ('${gid}', 9, 9, 0, 'x', 'T1'); INSERT OR IGNORE INTO tiles (game_id, x, y, z, charted_at, entry_id) VALUES ('${gid}', 8, 8, 0, 'x', 'T2')`);
  const api2 = (await client(A).get("/tiled/api/board")).data;
  const t1 = api2.tiles.find((t) => t.entry === "T1") || one, t2 = api2.tiles.find((t) => t.entry === "T2");
  check("a tile with an entry lists entry, name and art url; a blank tile lists nulls",
    t1 && t1.name === "Grass" && t1.art === "/tiled/art/082f6da2ebcfc648649a920fb91e76e510a2cec41cc3bbde3b94b7074ef19434"
    && t2 && t2.name === "Bog" && t2.art === null && blank && blank.name === null && blank.art === null && blank.entry === null, J([t1, t2, blank]));
  check("the board stays public and carries no ids or emails", !JSON.stringify(api2).includes("@") && !("entry_id" in api2.tiles[0]));
  d1(state, `UPDATE tiles SET entry_id = 'T9' WHERE game_id = '${gid}' AND x = 8 AND y = 8; INSERT OR REPLACE INTO tiles (game_id, x, y, z, charted_at, entry_id) VALUES ('${gid}', 9, 9, 0, 'x', 'C1')`);
  const dangling = (await client(A).get("/tiled/api/board")).data.tiles;
  check("a tile whose entry the catalog no longer has (or that is not a tile entry) is listed as blank, so no card is offered that cannot open", [[8, 8], [9, 9]].every(([x, y]) => { const t = dangling.find((d) => d.x === x && d.y === y); return t && t.entry === null && t.name === null && t.art === null; }), J(dangling.filter((d) => d.x >= 8 && d.y >= 8)));
  const rep = await ana.post("/tiled/api/action", { kind: "move", x: 3, y: 2, z: 0 });
  check("a second move the same day is refused as before (the capability changed nothing about turns)", rep.status !== 200, rep.text);
} catch (e) {
  fail++; console.log("  FAIL  harness error:", e?.stack || e);
  if (srv) console.log(srv.log().slice(-2500));
} finally {
  await srv?.stop(); await stub?.stop();
}
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
