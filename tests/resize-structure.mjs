// scripts/resize-structure.mjs, the operator's one-time growth of a placed structure (Buster, 2026-12-02: the House 2x2 -> 4x4 from the same anchor): on a throwaway LOCAL D1 with the real migrations, never a remote one.
// Pinned: the dry run reads and writes nothing and says what would be charted and who ends up inside; --apply changes the row (same anchor, new size) and charts exactly the missing tiles as blank tiles, leaving charted ones (and
// their tile entries) alone; a second apply changes nothing; it refuses (and writes nothing, not even tiles) when another live structure is in the way, when the structure is gone or not there, or on bad sizes; the update only
// fires on the row as it was read. Run: node tests/resize-structure.mjs
import { execFileSync } from "node:child_process";
import { ROOT, d1, migrate, newState } from "./lib.mjs";
import { plan, apply, describe, statements, openDb, remoteArgs, parseWrangler } from "../scripts/resize-structure.mjs";

let pass = 0, fail = 0;
const check = (name, ok, detail = "") => { if (ok) { pass++; console.log(`  ok    ${name}`); } else { fail++; console.log(`  FAIL  ${name}${detail ? "  -> " + detail : ""}`); } };
const J = JSON.stringify;
const state = newState();
const T = "2026-12-02T00:00:00.000Z";
migrate(state);
const sql = (s) => d1(state, s);
const run = openDb({ local: state });
const refuses = async (f) => { try { await f(); return null; } catch (e) { return String(e.message); } };
const rows = () => J({ s: sql("SELECT id, x, y, z, w, h, gone_day FROM structures ORDER BY id"), t: sql("SELECT x, y, z, entry_id FROM tiles ORDER BY x, y, z") });

// the live Rickshaw shape: the island x -4..3, y -4..3 plus a strip east to x=6 (charted by play); the House 2x2 at (4,-3); so x=7 is NOT charted
sql(`INSERT INTO games (id, slug, name, repo, join_code, status, created_at, day) VALUES ('g1','rick','Rick','a/c','ONE22222','playing','${T}', 8)`);
sql(`INSERT INTO games (id, slug, name, repo, join_code, status, created_at, day) VALUES ('g2','other','Other','a/d','TWO22222','playing','${T}', 8)`);
sql("DELETE FROM tiles");
for (const g of ["g1", "g2"]) for (let x = -4; x <= 6; x++) for (let y = -4; y <= 3; y++) sql(`INSERT INTO tiles (game_id, x, y, z, charted_at, entry_id) VALUES ('${g}', ${x}, ${y}, 0, '${T}', ${x === 5 && y === 0 ? "'T1'" : "NULL"})`);
sql(`INSERT INTO structures (game_id, entry_id, x, y, z, w, h, placed_day) VALUES ('g1','S1',4,-3,0,2,2,4)`);        // id 1: the House
sql(`INSERT INTO structures (game_id, entry_id, x, y, z, w, h, placed_day) VALUES ('g1','S2',-2,-2,0,1,1,5)`);       // id 2: a Chest far away
sql(`INSERT INTO structures (game_id, entry_id, x, y, z, w, h, placed_day) VALUES ('g2','S1',4,-3,0,2,2,4)`);        // id 3: another game's House: not touched
sql(`INSERT INTO players (id, game_id, email, display_name, color, turn_order, joined_at, x, y) VALUES ('p0','g1','a@x.test','Ada','teal',0,'${T}',4,-3), ('p1','g1','b@x.test','Bo','cobalt',1,'${T}',6,-1), ('p2','g1','c@x.test','Cy','jade',2,'${T}',0,0)`);
sql(`INSERT INTO creatures (game_id, entry_id, x, y, z, hearts, appeared_day) VALUES ('g1','C2',5,0,0,3,6), ('g1','C3',2,2,0,3,6)`);

console.log("the dry run");
{
  const before = rows();
  const p = await plan({ run, slug: "rick", id: 1, w: 4, h: 4 });
  check("reads the House as placed (2x2 at 4,-3) and keeps its anchor: after is 4x4 at the same x and y, covering x 4..7, y -3..0", J([p.before.w, p.before.h, p.before.x, p.before.y]) === J([2, 2, 4, -3]) && J([p.after.x, p.after.y, p.after.w, p.after.h]) === J([4, -3, 4, 4]));
  check("the uncharted tiles are exactly x=7 for y -3..0, found by reading the tiles table (not computed from the arguments)", J(p.missing) === J([[7, -3], [7, -2], [7, -1], [7, 0]]), J(p.missing));
  check("who ends up inside: Ada (already inside) and Bo (6,-1: NEW) and the Mole at 5,0 (NEW); Cy at 0,0 and the creature at 2,2 are outside", J(p.players.map((x) => [x.name, x.wasInside])) === J([["Ada", true], ["Bo", false]]) && J(p.creatures.map((x) => [x.entry_id, x.wasInside])) === J([["C2", false]]), J([p.players, p.creatures]));
  const text = describe(p).join("\n");
  check("the printout names the before and after rows with their labels, the tiles to chart and the new arrivals", /before: 2x2 at x=4, y=-3 \(3S 5E\)/.test(text) && /after:  4x4 at x=4, y=-3 \(3S 5E\), covers x 4\.\.7, y -3\.\.0/.test(text) && /tiles it would CHART \(4, blank/.test(text) && /7,-3 \(3S 8E\)/.test(text) && /Bo at 6,-1 \(NEW/.test(text) && /C2#1 at 5,0 \(NEW/.test(text), text);
  check("a dry run writes nothing", rows() === before);
  check("no conflicts: no other live structure is in the new footprint", p.conflicts.length === 0);
}
console.log("--apply");
{
  const p = await plan({ run, slug: "rick", id: 1, w: 4, h: 4 });
  const row = await apply(p, run, T);
  check("the row reads back 4x4 at the same anchor, alive", J([row.w, row.h, row.x, row.y, row.gone_day]) === J([4, 4, 4, -3, null]), J(row));
  check("the four missing tiles are charted, blank (no tile entry), at z 0, with the stamp given", J(sql("SELECT x, y, z, entry_id, charted_at FROM tiles WHERE game_id = 'g1' AND x = 7 ORDER BY y")) === J([-3, -2, -1, 0].map((y) => ({ x: 7, y, z: 0, entry_id: null, charted_at: T }))));
  check("every one of the 16 tiles of the footprint is charted", sql("SELECT COUNT(*) AS n FROM tiles WHERE game_id = 'g1' AND x BETWEEN 4 AND 7 AND y BETWEEN -3 AND 0")[0].n === 16);
  check("a tile that was charted keeps its entry (5,0 is T1): charting is insert-if-absent", sql("SELECT entry_id FROM tiles WHERE game_id = 'g1' AND x = 5 AND y = 0")[0].entry_id === "T1");
  check("nothing else moved: the Chest, the other game's House and its tiles, every piece and creature", J(sql("SELECT id, x, y, w, h FROM structures WHERE id <> 1 ORDER BY id")) === J([{ id: 2, x: -2, y: -2, w: 1, h: 1 }, { id: 3, x: 4, y: -3, w: 2, h: 2 }]) && sql("SELECT COUNT(*) AS n FROM tiles WHERE game_id = 'g2'")[0].n === 11 * 8 && J(sql("SELECT x, y FROM players ORDER BY id")) === J([{ x: 4, y: -3 }, { x: 6, y: -1 }, { x: 0, y: 0 }]) && J(sql("SELECT x, y FROM creatures ORDER BY id")) === J([{ x: 5, y: 0 }, { x: 2, y: 2 }]));
  const after = rows();
  const p2 = await plan({ run, slug: "rick", id: 1, w: 4, h: 4 });
  check("a second run finds nothing to chart and changes nothing", p2.missing.length === 0 && p2.players.every((x) => x.wasInside) && (await apply(p2, run, T)) && rows() === after);
}
console.log("refusals write nothing");
{
  const before = rows();
  const grow = await plan({ run, slug: "rick", id: 2, w: 3, h: 3, x: 3, y: -3 });
  check("a footprint over another live structure is a conflict in the plan (the Chest at -2,-2 is not, the House at 4..7 is)", grow.conflicts.length === 1 && grow.conflicts[0].id === 1);
  check("and apply refuses it: not one tile is charted and the row is as it was", /overlaps another live structure/.test((await refuses(() => apply(grow, run, T))) ?? "") && rows() === before);
  check("a structure that is not there, in another game, or a game that is not there is refused", /no structure row 99/.test((await refuses(() => plan({ run, slug: "rick", id: 99, w: 2, h: 2 }))) ?? "") && /no structure row 3/.test((await refuses(() => plan({ run, slug: "rick", id: 3, w: 2, h: 2 }))) ?? "") && /no game "nope"/.test((await refuses(() => plan({ run, slug: "nope", id: 1, w: 2, h: 2 }))) ?? ""));
  check("sizes must be whole numbers from 1 to 8, the id a whole number", (await Promise.all([[0, 4], [4, 0], [9, 4], [2.5, 2], [NaN, 2]].map(([w, h]) => refuses(() => plan({ run, slug: "rick", id: 1, w, h }))))).every((m) => /must be a whole number from 1 to 8/.test(m ?? "")) && /structure id/.test((await refuses(() => plan({ run, slug: "rick", id: NaN, w: 2, h: 2 }))) ?? ""));
  sql("UPDATE structures SET gone_day = 7 WHERE id = 2");
  check("a structure that has left the board is refused", /is gone \(day 7\)/.test((await refuses(() => plan({ run, slug: "rick", id: 2, w: 2, h: 2 }))) ?? ""));
  sql("UPDATE structures SET gone_day = NULL WHERE id = 2");
}
console.log("the guard on the update");
{
  const p = await plan({ run, slug: "rick", id: 2, w: 2, h: 2 });          // the Chest, read as 1x1 at -2,-2
  sql("UPDATE structures SET x = -3 WHERE id = 2");                          // somebody moved it after the read
  const m = await refuses(() => apply(p, run, T));
  check("the update only fires on the row as it was read: a row that changed since the read is NOT overwritten, and apply says so", /did not change as planned/.test(m ?? "") && sql("SELECT x, w FROM structures WHERE id = 2")[0].x === -3 && sql("SELECT w FROM structures WHERE id = 2")[0].w === 1, m);
  check("statements are INSERT OR IGNORE tiles then one guarded UPDATE", (() => { const st = statements(p, T); return st.slice(0, -1).every((s) => /^INSERT OR IGNORE INTO tiles/.test(s)) && /^UPDATE structures SET .* AND x = -2 AND y = -2 AND w = 1 AND h = 1 AND NOT EXISTS \(SELECT 1 FROM structures o /.test(st.at(-1)); })());
}
console.log("an overlap that appears between the dry run and --apply");
{
  const p = await plan({ run, slug: "rick", id: 2, w: 3, h: 3 });          // the Chest (1x1, anchor -3,-2 after the guard test) read growing to 3x3, x -3..-1, y -2..0: free today
  check("(it is free when read)", p.conflicts.length === 0 && p.before.x === -3 && p.before.y === -2);
  sql("INSERT INTO structures (game_id, entry_id, x, y, z, w, h, placed_day) VALUES ('g1','S9',-1,0,0,1,1,9)");   // somebody placed a structure on -1,0, inside the footprint
  const m = await refuses(() => apply(p, run, T));
  const row = sql("SELECT w, h FROM structures WHERE id = 2")[0];
  check("a structure placed on the new footprint after the dry run is not built over: the update does not fire and apply says the row was left alone", /did not change as planned/.test(m ?? "") && row.w === 1 && row.h === 1, J([m, row]));
  sql("DELETE FROM structures WHERE entry_id = 'S9'");
}
console.log("the overlap guard's edges (a structure that only touches is no overlap; one at either corner is; another level or a gone one is not)");
{
  // the Chest (id 2) is 1x1 at -3,-2 after the tests above; read it growing to 3x3: x -3..-1, y -2..0
  const ins = (e, x, y, z = 0, gone = "NULL") => sql(`INSERT INTO structures (game_id, entry_id, x, y, z, w, h, placed_day, gone_day) VALUES ('g1','${e}',${x},${y},${z},1,1,9,${gone})`);
  const tryGrow = async (inserts) => {
    const p = await plan({ run, slug: "rick", id: 2, w: 3, h: 3 });
    inserts();
    const m = await refuses(() => apply(p, run, T));
    const w = sql("SELECT w FROM structures WHERE id = 2")[0].w;
    if (w !== 1) sql("UPDATE structures SET w = 1, h = 1 WHERE id = 2");   // put the Chest back for the next case
    sql("DELETE FROM structures WHERE entry_id LIKE 'E%'");
    return { m, grew: w === 3 };
  };
  const east = await tryGrow(() => ins("E1", 0, -2));      // x = nx + w: touches the east edge
  const north = await tryGrow(() => ins("E2", -3, 1));     // y = ny + h: touches the north edge
  const west = await tryGrow(() => ins("E3", -4, -2));     // x = nx - 1
  check("structures that only touch the new footprint (one tile past each edge) do not block it", east.grew && north.grew && west.grew && east.m === null && north.m === null, J([east, north, west]));
  const lo = await tryGrow(() => ins("E4", -3, -2));       // the minimum corner (nx, ny)
  const hi = await tryGrow(() => ins("E5", -1, 0));        // the maximum corner (nx+w-1, ny+h-1)
  check("a structure on the minimum corner, or on the maximum corner, blocks it", !lo.grew && !hi.grew && /did not change as planned/.test(lo.m ?? "") && /did not change as planned/.test(hi.m ?? ""), J([lo, hi]));
  const other = await tryGrow(() => { ins("E6", -2, -1, 1); ins("E7", -2, -1, 0, "8"); });   // another level; one that has left the board
  check("a structure on another level, or one that has gone, does not block it", other.grew && other.m === null, J(other));
}
console.log("a move: --x/--y put the new anchor somewhere else");
{
  const ins = (e, x, y, w, h) => sql(`INSERT INTO structures (game_id, entry_id, x, y, z, w, h, placed_day) VALUES ('g1','${e}',${x},${y},0,${w},${h},9)`);
  ins("E8", 5, 2, 1, 1);
  const p = await plan({ run, slug: "rick", id: 2, w: 2, h: 2, x: 4, y: 2 });          // the Chest moved to 4,2 and made 2x2: x 4..5, y 2..3 holds E8 at 5,2
  check("the plan sees an overlap at the NEW anchor (the guard and the dry run both use it), and says the old anchor is not what counts", p.conflicts.length === 1 && p.conflicts[0].entry_id === "E8" && p.after.x === 4 && p.after.y === 2 && p.before.x === -3);
  sql("DELETE FROM structures WHERE entry_id = 'E8'");
  const q2 = await plan({ run, slug: "rick", id: 2, w: 2, h: 2, x: 4, y: 2 });
  const row = await apply(q2, run, T);
  check("with the way clear it moves and grows in one step: the row reads back 2x2 at 4,2 and the tiles there are charted", J([row.x, row.y, row.w, row.h]) === J([4, 2, 2, 2]) && sql("SELECT COUNT(*) AS n FROM tiles WHERE game_id = 'g1' AND x BETWEEN 4 AND 5 AND y BETWEEN 2 AND 3")[0].n === 4);
  sql("UPDATE structures SET x = -3, y = -2, w = 1, h = 1 WHERE id = 2");
}
console.log("the remote path (its arguments only: never run here)");
{
  const prod = remoteArgs({ sql: "SELECT 1" }), prev = remoteArgs({ sql: "SELECT 1", db: "promptocracy-preview", config: "wrangler.preview-migrations.toml" });
  check("production is `wrangler d1 execute promptocracy --remote --json --command <sql>`; the preview database takes --db and the migrations config", J(prod) === J(["wrangler", "d1", "execute", "promptocracy", "--remote", "--json", "--command", "SELECT 1"]) && prev.includes("promptocracy-preview") && prev.slice(-2).join(" ") === "--config wrangler.preview-migrations.toml" && prev.includes("--remote"));
  const out = '\u001b[33m[wrangler:info] a notice\u001b[0m\n[warn] something\n[\n  {\n    "results": [ { "id": 1, "w": 2 } ],\n    "success": true\n  }\n]\n';
  check("wrangler's output is read from the JSON array even after [wrangler:info] and [warn] lines; no JSON is an error naming what it saw; an empty result list is no rows", J(parseWrangler(out)) === J([{ id: 1, w: 2 }]) && J(parseWrangler('[\n  {"results": [], "success": true}\n]')) === "[]" && /no JSON in wrangler's output: boom/.test((() => { try { parseWrangler("boom"); return ""; } catch (e) { return e.message; } })()));
}
console.log("the command line");
{
  const cli = (...a) => { try { return { code: 0, out: execFileSync("node", [`${ROOT}/scripts/resize-structure.mjs`, ...a, "--local", state], { encoding: "utf8", timeout: 60000, stdio: "pipe" }) }; } catch (e) { return { code: e.status, out: String(e.stdout ?? "") + String(e.stderr ?? "") }; } };
  sql("UPDATE structures SET x = -2, w = 1, h = 1 WHERE id = 2");
  const dry = cli("rick", "2", "--w", "2", "--h", "2");
  check("the dry run (the default) prints the plan and 'dry run: nothing written', exit 0, and writes nothing", dry.code === 0 && /dry run: nothing written/.test(dry.out) && /before: 1x1 at x=-2, y=-2/.test(dry.out) && sql("SELECT w FROM structures WHERE id = 2")[0].w === 1, dry.out);
  const done = cli("rick", "2", "--w", "2", "--h", "2", "--apply");
  check("--apply does it and says the row reads back, exit 0", done.code === 0 && /reads back as 2x2 at x=-2, y=-2/.test(done.out) && sql("SELECT w, h FROM structures WHERE id = 2")[0].w === 2, done.out);
  const bad = cli("rick", "1", "--w", "9", "--h", "9", "--apply");
  check("a refusal exits 1 with the reason on stderr", bad.code === 1 && /resize-structure: --w must be a whole number from 1 to 8/.test(bad.out), bad.out);
  const noArgs = cli("rick", "1");
  check("a missing size is a usage error, exit 2", noArgs.code === 2 && /usage:/.test(noArgs.out), noArgs.out);
  const clash = cli("rick", "2", "--w", "4", "--h", "4", "--x", "3", "--y", "-3", "--apply");
  check("an overlap exits 1 and writes nothing", clash.code === 1 && /REFUSED/.test(clash.out) && sql("SELECT w FROM structures WHERE id = 2")[0].w === 2, clash.out);
}
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
