// Back-to-front order on the board: a piece or creature beside a multi-tile structure draws in front of it when it stands in front, behind it when it stands behind
// (Buster, 2026-12-04: "my piece is showing up behind the house"). One number per footprint (x + y of its front corner) can't order a 1x1 piece against a 4x4 House;
// the order is by footprints (public/js/depth.js). Runs sceneSVG from public/js/board.js in node (no browser): the page's absolute /js/ imports are mapped to public/js.
// Run: node tests/board-depth.mjs
import { register } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import { dirname, join } from "node:path";

const PUB = join(dirname(fileURLToPath(import.meta.url)), "..", "public");
register("data:text/javascript," + encodeURIComponent(`export async function resolve(s, c, n) { return s.startsWith("/js/") ? n(${JSON.stringify(pathToFileURL(PUB).href)} + s, c) : n(s, c); }`));
const { sceneSVG } = await import(pathToFileURL(join(PUB, "js/board.js")).href);

let pass = 0, fail = 0;
const check = (name, ok, detail = "") => { if (ok) { pass++; console.log(`  ok    ${name}`); } else { fail++; console.log(`  FAIL  ${name}${detail ? "  -> " + detail : ""}`); } };

const ART = "/g/art/" + "a".repeat(64);
const COL = { key: "teal", main: "#22817E", shade: "#135553", tint: "#73A3A0", deep: "#0F3433", hex: "#22817E" };
const tiles = []; for (let x = -4; x < 14; x++) for (let y = -4; y < 14; y++) tiles.push({ x, y, z: 0 });
const at = (x, y) => ({ x, y, z: 0 });
const house = { id: 1, name: "House", art: ART, w: 4, h: 4, at: at(3, 3) };   // covers x 3..6, y 3..6; its front corner is (3,3)
const piece = (x, y, key = "teal") => ({ name: key, color: { ...COL, key }, shape: "pawn", at: at(x, y) });
const creature = (id, x, y) => ({ id, name: "C" + id, art: ART, at: at(x, y) });
// the order the figures are drawn in (first = furthest back): "S1" a structure, "P:teal" a piece, "C:9" a creature
const order = (board) => {
  const m = sceneSVG({ tiles, pieces: [], creatures: [], structures: [], ...board }, { id: "t" }).markup;
  return [...m.matchAll(/<g class="(structure-art|piece|creature)" data-(structure|piece|creature)="([^"]+)"/g)].map((r) => ({ structure: "S", piece: "P", creature: "C" }[r[2]] + ":" + r[3]));
};
const before = (o, a, b) => o.indexOf(a) >= 0 && o.indexOf(b) >= 0 && o.indexOf(a) < o.indexOf(b);

console.log("a piece beside a 4x4 structure");
let o = order({ structures: [house], pieces: [piece(2, 6)] });   // left of it, at its far end: stands in front (smaller x)
check("left-front: the piece (2,6) is in front of the House, so the House draws first", before(o, "S:1", "P:teal"), o.join());
o = order({ structures: [house], pieces: [piece(2, 3)] });
check("left of its front corner: in front", before(o, "S:1", "P:teal"), o.join());
o = order({ structures: [house], pieces: [piece(6, 2)] });   // right-front (smaller y)
check("right-front: the piece (6,2) is in front of the House", before(o, "S:1", "P:teal"), o.join());
o = order({ structures: [house], pieces: [piece(2, 2)] });
check("directly in front (both smaller): in front", before(o, "S:1", "P:teal"), o.join());
o = order({ structures: [house], pieces: [piece(7, 7)] });
check("directly behind (both larger): the House draws over it", before(o, "P:teal", "S:1"), o.join());
o = order({ structures: [house], pieces: [piece(4, 7)] });
check("behind its back-left wall (larger y, inside its x range): behind", before(o, "P:teal", "S:1"), o.join());
o = order({ structures: [house], pieces: [piece(7, 4)] });
check("behind its back-right wall (larger x, inside its y range): behind", before(o, "P:teal", "S:1"), o.join());

console.log("a creature, a second piece and a second structure");
o = order({ structures: [house], creatures: [creature(9, 2, 5)], pieces: [piece(5, 2, "red")] });
check("a creature at the left side and a piece at the right side are both in front of the House", before(o, "S:1", "C:9") && before(o, "S:1", "P:red"), o.join());
const shed = { id: 2, name: "Shed", art: ART, w: 1, h: 1, at: at(1, 8) };   // 1x1, left of the House's far end
o = order({ structures: [house, shed], pieces: [piece(2, 6)] });
check("a second structure (1x1 at 1,8) stands left of the House: the House draws first, then the piece in front of it", before(o, "S:1", "P:teal"), o.join());
const wall = { id: 3, name: "Wall", art: ART, w: 4, h: 1, at: at(3, 9) };   // behind the House (larger y)
o = order({ structures: [house, wall] });
check("a structure wholly behind another draws first", before(o, "S:3", "S:1"), o.join());
o = order({ structures: [house, { ...wall, at: at(3, 0), h: 1 }] });
check("a structure wholly in front of another draws after it", before(o, "S:1", "S:3"), o.join());

console.log("occupants and what stays as it was");
o = order({ structures: [{ ...house, w: 1, h: 1, at: at(3, 3) }], pieces: [piece(3, 3)], creatures: [creature(9, 3, 3)] });
check("a piece and a creature standing ON a 1x1 structure's tile draw in front of it", before(o, "S:1", "P:teal") && before(o, "S:1", "C:9"), o.join());
o = order({ pieces: [piece(1, 1, "a"), piece(5, 0, "b"), piece(0, 5, "c")] });
check("1x1 pieces keep the old order: nearest (smaller x + y) draws last, a tie keeps its place", o[2] === "P:a" && o.length === 3, o.join());
o = order({ pieces: [piece(3, 3, "mid"), piece(0, 0, "near"), piece(8, 8, "far")] });
check("three pieces on a diagonal draw far, mid, near", o.join() === "P:far,P:mid,P:near", o.join());
// Codex P2 (12-04): with no structure under them, a piece and a creature must not read each other as the structure they stand on (onStructure() is undefined, and so is a piece's item.o)
o = order({ pieces: [piece(0, 0)], creatures: [creature(9, 1, 1)] });
check("no structures: a creature behind a piece (larger x + y) draws first", before(o, "C:9", "P:teal"), o.join());
o = order({ structures: [house], pieces: [piece(0, 0), piece(1, 1, "red")], creatures: [creature(9, 1, 0)] });
check("off-structure pieces and creatures keep their own order next to a structure", before(o, "P:red", "P:teal") && before(o, "C:9", "P:teal"), o.join());
const m = sceneSVG({ tiles, pieces: [piece(2, 6)], creatures: [], structures: [house] }, { id: "t" }).markup;
const shadows = [...m.matchAll(/class="(piece-shadow|creature-shadow|piece|structure-art|creature)"/g)].map((r) => r[1]);
check("every shadow is drawn before every figure", shadows.lastIndexOf("piece-shadow") < Math.min(...["piece", "structure-art"].map((k) => shadows.indexOf(k))), shadows.join());
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
