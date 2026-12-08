// The retile power (capability `retile`; rule 701.1, Rickshaw 533.1), in plain node: a night rule gives a tile that is already charted another catalog tile entry.
// Run: node tests/retile.mjs. Nothing here touches Cloudflare or a database.
import { readFileSync } from "node:fs";
import { assembleRules, effects, makeContext, makeTiles, validateEffect } from "../src/engine/hooks.js";
import { applyBoard, createBoard, runNight } from "../src/engine/board-night.js";
import { getSettings } from "../src/lib/settings.js";

let pass = 0, fail = 0;
const check = (name, ok, detail = "") => { if (ok) { pass++; console.log(`  ok    ${name}`); } else { fail++; console.log(`  FAIL  ${name}${detail ? "  -> " + detail : ""}`); } };
const J = JSON.stringify;
const throws = (f) => { try { f(); return ""; } catch (e) { return String(e.message); } };
const t = (x, y, z = 0) => ({ x, y, z });
const catalog = [{ id: "T1", kind: "tile", name: "Grass", attrs: {} }, { id: "T2", kind: "tile", name: "Red Grass", attrs: {} }, { id: "C1", kind: "creature", name: "Blob", attrs: {} }];
const grid = () => makeTiles([{ x: 0, y: 0, z: 0, entry: "T1", hills: 2 }, { x: 1, y: 0, z: 0, entry: null, hills: null }, { x: 2, y: 0, z: 0, entry: "T2", hills: 0 }]);
const base = () => ({ day: 4, now: "x", settings: getSettings({}), catalog, tiles: grid(), rng: () => 0 });
const P = [{ ref: "a", color: "teal", x: 0, y: 0, z: 0, hearts: 3, state: "living", deadDay: null }];
const run = (mods, tiles = grid()) => {
  let seen = null;
  const rules = assembleRules([{ rule: 107, applyOrder: (_c, p) => p }, { rule: 505, spawnTile: () => null }, ...mods.map((m) => (m.spy ? { rule: m.rule, night: (ctx) => { seen = ctx; return []; } } : m))]);
  const ctx0 = makeContext({ ...base(), tiles, players: P, creatures: [] });
  const board = createBoard({ n: 4, tiles, catalog, nextId: 1, players: P.map((p) => ({ ...p })), creatures: [] });
  const joined = runNight(rules, board, { ctx: ctx0, base: { ...base(), tiles }, info: { applied: [] } });
  return { board, joined, seen: () => seen };
};

console.log("retile: the effect");
check("effects.retile builds the effect and validation accepts it", J(effects.retile(t(1, 0), "T2")) === J({ type: "retile", tile: t(1, 0), entry: "T2" }) && validateEffect(effects.retile(t(1, 0), "T2")) === null);
check("a missing tile or entry, or a bad coordinate, is refused by validation", [{ type: "retile", entry: "T2" }, { type: "retile", tile: t(1, 0) }, { type: "retile", tile: { x: 1.5, y: 0 }, entry: "T2" }, { type: "retile", tile: t(1, 0), entry: "" }].every((e) => validateEffect(e) !== null));

console.log("retile: the night's board");
{
  const { board, seen } = run([{ rule: 610, night: () => [effects.retile(t(1, 0), "T2"), effects.retile(t(0, 0), "T2")] }, { rule: 611, spy: true }]);
  const ops = board.result().ops.filter((o) => o.op === "retile");
  check("two retiles write two ops, each with the tile, the new entry and the entry it had", J(ops.map((o) => [o.x, o.y, o.entry, o.from, o.rule])) === J([[1, 0, "T2", null, 610], [0, 0, "T2", "T1", 610]]), J(ops));
  const s = seen();
  check("the NEXT night rule sees the new entries in ctx.tiles on the same night (602.6), hills and the untouched tile unchanged", s.tiles.get(1, 0).entry === "T2" && s.tiles.get(0, 0).entry === "T2" && s.tiles.get(0, 0).hills === 2 && s.tiles.get(2, 0).entry === "T2" && s.tiles.size === 3, J(s.tiles.list()));
}
{
  const { board } = run([{ rule: 610, night: () => [effects.retile(t(0, 0), "T2")] }, { rule: 611, night: () => [effects.retile(t(0, 0), "T2")] }, { rule: 612, night: () => [effects.retile(t(0, 0), "T1")] }]);
  check("a retile to the entry the tile already has writes nothing; a later rule can change it back, and the op says from what", J(board.result().ops.map((o) => [o.entry, o.from])) === J([["T2", "T1"], ["T1", "T2"]]), J(board.result().ops));
}
check("an uncharted tile is refused, and the night refuses it rather than dropping it", /not charted/.test(throws(() => applyBoard({ n: 4, effects: [effects.retile(t(9, 9), "T2")], tiles: grid(), catalog, nextId: 1, players: [], creatures: [] }))));
check("an entry that is not in the catalog, or is not a tile entry, is refused", /not a tile entry/.test(throws(() => applyBoard({ n: 4, effects: [effects.retile(t(0, 0), "T9")], tiles: grid(), catalog, nextId: 1, players: [], creatures: [] })))
  && /not a tile entry/.test(throws(() => applyBoard({ n: 4, effects: [effects.retile(t(0, 0), "C1")], tiles: grid(), catalog, nextId: 1, players: [], creatures: [] }))));
{
  // all or nothing: a list the board refuses partway leaves no retile behind (the skip backstop of rule 107.6)
  const board = createBoard({ n: 4, tiles: grid(), catalog, nextId: 1, players: [], creatures: [] });
  const before = J(board.snapshot());
  const msg = throws(() => board.apply([effects.retile(t(1, 0), "T2"), effects.retile(t(9, 9), "T2")]));
  check("a list refused partway leaves no retile on the board or in its snapshot", /not charted/.test(msg) && board.result().ops.length === 0 && J(board.snapshot()) === before, msg);
}
{
  // the snapshot carries the overlay only when a rule retiled; a refused later list rolls back to the EARLIER retile, not to nothing; z other than 0 works
  const z1 = makeTiles([{ x: 0, y: 0, z: 0, entry: "T1" }, { x: 0, y: 0, z: 1, entry: "T1" }, { x: 1, y: 0, z: 0, entry: "T1" }]);
  const board = createBoard({ n: 4, tiles: z1, catalog, nextId: 1, players: [], creatures: [] });
  check("a night with no retile: the snapshot has no tiles key, so the caller's tiles are used as they are", !("tiles" in board.snapshot()));
  board.apply([effects.retile(t(0, 0, 1), "T2")]);
  const msg = throws(() => board.apply([effects.retile(t(1, 0), "T2"), effects.retile(t(9, 9), "T2")]));
  const snap = board.snapshot().tiles;
  check("a tile above ground (z 1) is retiled on its own level only; a refused later list leaves the earlier retile and undoes its own (ending and stepGuard read this snapshot)",
    /not charted/.test(msg) && snap.get(0, 0, 1).entry === "T2" && snap.get(0, 0, 0).entry === "T1" && snap.get(1, 0, 0).entry === "T1" && board.result().ops.length === 1, msg);
}

console.log("retile: the host");
{
  const host = readFileSync(new URL("../src/engine/host.ts", import.meta.url), "utf8");
  const i = host.indexOf('op.op === "retile"');
  const block = host.slice(i, host.indexOf('op.op === "step"', i));
  check("the host writes only tiles.entry_id, guarded by BOARD_OPEN, so a retried night changes nothing twice, and never touches hills", i > 0 && /UPDATE tiles SET entry_id = \?/.test(block) && /\$\{open\}/.test(block) && !/prepare\(`[^`]*hills/.test(block) && /ev\("tile_retiled"/.test(block));
  check("every ctx the host builds after the board (the night, dayEnd, ending) reads the overlaid tiles", /tiles: board\.snapshot\(\)\.tiles \?\? tiles, rng: rngOf\(env, game, `night \$\{n\} ending`\)/.test(host));
}
console.log(`\nretile: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
