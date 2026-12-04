// The 3D board's mapping, with no WebGL (public/js/board3d-scene.js): the SAME /api/board data the SVG renderer draws -> the list of things a 3D scene holds
// (tile blocks, fog, upright pictures with a ground point and a size in tiles). Run: node tests/board3d-scene.mjs
import { scene3D, WORLD_PER_PX, groundOfView, viewOfGround, tileAtWorld, worldOfTile, fitCard } from "../public/js/board3d-scene.js";
import { structureArt, creatureArtPlace, HW, HH } from "../public/js/pieces.js";
import { HEIGHT } from "../public/js/pieces-data.js";

let pass = 0, fail = 0;
const check = (name, ok, detail = "") => { if (ok) { pass++; console.log(`  ok    ${name}`); } else { fail++; console.log(`  FAIL  ${name}${detail ? "  -> " + detail : ""}`); } };
const J = (x) => JSON.stringify(x);
const near = (a, b, e = 1e-9) => Math.abs(a - b) < e;
const A = (c) => `/rickshaw-1/art/${c.repeat(64)}`;
const HOUSE = { w: 468, h: 512, cx: 236, cy: 363.49, rx: 207, top: 10, front: 502 };
const CAT = { w: 300, h: 260, cx: 150, cy: 235, rx: 90, top: 8, front: 250 };
const cut = (addr, stance) => ({ art: addr + "/cut", stance });

const color = (key, hex) => ({ key, name: key, hex, main: hex, shade: hex, tint: hex, deep: hex });
const tiles = [];
for (let x = -5; x <= 3; x++) for (let y = -5; y <= 3; y++) tiles.push({ x, y, z: 0, label: `${x},${y}`, entry: null, name: null, art: null });
tiles.push({ x: 0, y: 0, z: 1, label: "up", entry: null, name: null, art: null });          // inside a building (z > 0): not on the ground
tiles.find((t) => t.x === 2 && t.y === 2).art = A("a");                                        // a tile entry's drawing
const board = {
  tiles,
  pieces: [
    { name: "Ana", color: color("teal", "#0F9D8A"), shape: "pawn", mirrored: false, at: { x: 0, y: 0, z: 0 }, state: "living" },
    { name: "Bo", color: color("cobalt", "#2F5DB5"), shape: "keeper", mirrored: true, at: { x: 1, y: 0, z: 0 }, state: "living" },       // on the Flower (a 1x1 that is not a building)
    { name: "Cy", color: color("vermilion", "#D6452B"), shape: "pawn", mirrored: false, at: { x: -3, y: -3, z: 0 }, state: "living" },   // inside the House: not drawn
    { name: "Di", color: color("sky", "#58A6E0"), shape: "pawn", mirrored: false, at: { x: 0, y: 0, z: 1 }, state: "living" },         // z > 0: not drawn
    { name: "Ed", color: color("jade", "#2E8B57"), shape: "pawn", mirrored: false, at: { x: 2, y: -2, z: 0 }, state: "dead" },
  ],
  creatures: [
    { id: 7, entry: "C2", name: "Pancake", kind: "creature", art: A("c"), scale: "small", cut: cut(A("c"), CAT), resting: true, at: { x: -2, y: 2, z: 0 } },
    { id: 8, entry: "C1", name: "Blob", kind: "creature", art: null, resting: false, at: { x: 2, y: 0, z: 0 } },                       // a traced piece of its own
    { id: 9, entry: "C9", name: "Ghoul", kind: "creature", art: null, resting: false, at: { x: -1, y: 1, z: 0 } },                       // no drawing at all: the ring and its letter
    { id: 10, entry: "C2", name: "Pancake", kind: "creature", art: A("c"), cut: cut(A("c"), CAT), resting: false, at: { x: 1, y: 1, z: 1 } },   // z > 0
    { id: 11, entry: "C2", name: "Pancake", kind: "creature", art: A("c"), cut: cut(A("c"), CAT), resting: false, at: { x: -4, y: -4, z: 0 } },   // inside the House
  ],
  structures: [
    { id: 1, entry: "S1", name: "House", kind: "structure", w: 4, h: 4, building: true, art: A("e"), scale: "large", cut: cut(A("e"), HOUSE), at: { x: -4, y: -4, z: 0 } },
    { id: 2, entry: "S2", name: "Flower", kind: "structure", w: 1, h: 1, building: false, art: null, at: { x: 1, y: 0, z: 0 } },
    { id: 3, entry: "S1", name: "Cellar", kind: "structure", w: 2, h: 2, building: true, art: A("e"), cut: cut(A("e"), HOUSE), at: { x: 0, y: 0, z: 1 } },     // z > 0
  ],
};
const sc = scene3D(board, { me: "teal" });
const bb = (kind, id) => sc.billboards.find((b) => b.kind === kind && b.id === id);

// ---- tiles and fog
check("one block per charted ground tile (the z = 1 tile is not one)", sc.tiles.length === 81 && !sc.tiles.some((t) => t.z), String(sc.tiles.length));
check("a tile entry's drawing rides on its block, a blank tile has none", sc.tiles.find((t) => t.x === 2 && t.y === 2).art === A("a") && sc.tiles.find((t) => t.x === 0 && t.y === 0).art === null);
const chartedKeys = new Set(sc.tiles.map((t) => t.x + "," + t.y));
check("uncharted fog is only ever on uncharted ground, ring 1 then ring 2", sc.fog.length > 0 && sc.fog.every((f) => !chartedKeys.has(f.x + "," + f.y)) && sc.fog.every((f) => f.level === 1 || f.level === 2), J(sc.fog.slice(0, 2)));
const fogAt = (x, y) => sc.fog.find((f) => f.x === x && f.y === y);
check("the tile next to the island is ring 1, two away is ring 2, three away is not drawn", fogAt(4, 0)?.level === 1 && fogAt(5, 0)?.level === 2 && !fogAt(6, 0));
check("an island of 81 tiles is 9 x 9 with a ring of 2: 13 x 13 - 81 fog tiles", sc.fog.length === 13 * 13 - 81, String(sc.fog.length));

// ---- the 4x4 House: ONE picture at its footprint's centre, at the size the 2D board draws it
const house = bb("structure", 1), art = structureArt(board.structures[0]);
check("the 4x4 House stands at its footprint's centre (-2, -2)", house && near(house.foot.x, -2) && near(house.foot.y, -2), J(house && house.foot));
check("its picture is the 2D one's size: 0.92 of the 224 u footprint, in tiles (WORLD_PER_PX)", house && near(house.width, art.w * WORLD_PER_PX) && near(house.height, art.h * WORLD_PER_PX) && near(art.w, 0.92 * 8 * HW));
check("its picture's floor ellipse is on the footprint's centre: the picture's centre is offset by the stance, as in 2D", house && near(house.rect.l, -HOUSE.cx * (art.w / HOUSE.w) * WORLD_PER_PX) && near(house.rect.t, HOUSE.cy * (art.h / HOUSE.h) * WORLD_PER_PX));
check("its footprint is carried, and a tap on it resolves to a tile of it", house && J(house.footprint) === J({ x: -4, y: -4, w: 4, h: 4 }) && house.tile.x >= -4 && house.tile.x < 0 && house.tile.y >= -4 && house.tile.y < 0);
check("the picture is the entry's stored cut, as the 2D board draws it", house && house.image.href === A("e") + "/cut");
check("only one picture for the House (not one per tile)", sc.billboards.filter((b) => b.kind === "structure" && b.id === 1).length === 1);

// ---- pieces
const ana = bb("piece", "teal"), bo = bb("piece", "cobalt");
check("a piece stands on its tile's centre", ana && near(ana.foot.x, 0.5) && near(ana.foot.y, 0.5) && ana.tile.x === 0 && ana.tile.y === 0, J(ana && ana.foot));
const flower = bb("structure", 2);
check("a piece on a 1x1 structure (not a building) is drawn, in front of it (a higher layer at the same ground point)", bo && flower && near(bo.foot.x, flower.foot.x) && near(bo.foot.y, flower.foot.y) && bo.layer > flower.layer && bo.on === 2, J({ bo: bo && bo.layer, fl: flower && flower.layer }));
check("the structure with no drawing is a marker plate with the first letter of its entry id, as the 2D plate shows", flower && flower.marker && flower.marker.letter === "S" && flower.height > 0);
check("a piece inside the House is not drawn (the House carries it), a piece at z = 1 is not drawn", !bb("piece", "vermilion") && !bb("piece", "sky"));
check("a piece's picture is as tall as the 2D piece (HEIGHT x FIT x 1.1 tall), upright, in tiles", ana && ana.height > HEIGHT * WORLD_PER_PX * 0.9 && ana.height < HEIGHT * WORLD_PER_PX * 1.6 && ana.width > 0 && ana.piece && ana.piece.shape === "pawn", J(ana && [ana.width, ana.height]));
check("a mirrored piece keeps its colour and flag for its picture, its box is the same size", bo && bo.piece.mirrored === true && bo.piece.color.key === "cobalt");
const ed = bb("piece", "jade");
check("a dead piece lies where it fell: its picture is wider than tall (it is turned on its side)", ed && ed.width > ed.height, J(ed && [ed.width, ed.height]));
check("every piece has a rim in its colour on its tile", sc.rims.length === 3 && sc.rims.some((r) => r.hex === "#0F9D8A" && r.x === 0 && r.y === 0), J(sc.rims));

// ---- creatures
const cat = bb("creature", 7), place = creatureArtPlace(board.creatures[0]);
check("a creature with a cut drawing: the 2D board's numbers (creatureArtPlace), on its tile's centre", cat && near(cat.width, place.w * WORLD_PER_PX) && near(cat.height, place.h * WORLD_PER_PX) && near(cat.foot.x, -1.5) && near(cat.foot.y, 2.5), J(cat && [cat.width, cat.height, cat.foot]));
check("a resting creature keeps its z, placed where the 2D board puts it", cat && cat.zmark && cat.zmark.x > 0 && cat.zmark.y > 0 && !bb("creature", 8).zmark);
check("the Blob is a traced piece of its own", bb("creature", 8) && bb("creature", 8).piece && bb("creature", 8).piece.shape === "blob");
check("a creature with no drawing is the ring and its letter", bb("creature", 9) && bb("creature", 9).marker && bb("creature", 9).marker.letter === "C");
check("a creature at z = 1 and one inside the House are not drawn", !bb("creature", 10) && !bb("creature", 11));
check("a creature gets a contact shadow, a structure does not", cat.shadow > 0 && !house.shadow);

// ---- z > 0 is never in the scene
check("nothing at z > 0 anywhere in the scene (structure 3, piece Di, creature 10)", !bb("structure", 3) && sc.billboards.every((b) => b.tile.z === undefined || b.tile.z === 0));
check("billboards: House, Flower, 2 pieces + 1 dead, 3 creatures = 8 + ... (Ana, Bo, Ed)", sc.billboards.length === 1 + 1 + 3 + 3, String(sc.billboards.length));

// ---- the camera's maths
const g = groundOfView(...viewOfGround(2.25, -3.5));
check("the 2D view's centre and the 3D target convert both ways", near(g.x, 2.25) && near(g.y, -3.5), J(g));
check("a tile's world position: east is +X, north is -Z, and a point maps back to its tile", J(worldOfTile(3, 2)) === J({ x: 3.5, z: -2.5 }) && J(tileAtWorld(3.9, -2.1)) === J({ x: 3, y: 2 }) && J(tileAtWorld(-0.1, 0.1)) === J({ x: -1, y: -1 }));
check("WORLD_PER_PX: a tile's diagonal (2 x HW px) is the square root of 2 tiles", near(2 * HW * WORLD_PER_PX, Math.SQRT2));
check("the scene is data only (JSON-able: no DOM, no functions)", JSON.parse(JSON.stringify(sc)).billboards.length === sc.billboards.length);

// ---- a picture on its card keeps its shape as the SVG's preserveAspectRatio does: "xMidYMax meet" fits it inside the box, centred, its bottom on the box's
const rect = { l: -0.5, r: 0.5, b: 0, t: 2 };   // a 1 x 2 box (an uncut structure's), bottom at 0
check("a square drawing in a 1x2 \"xMidYMax meet\" box is 1x1, centred, standing on the box's bottom (not stretched to 1x2)", J(fitCard(rect, 1, "xMidYMax meet")) === J({ x: 0, y: 0.5, w: 1, h: 1 }), J(fitCard(rect, 1, "xMidYMax meet")));
check("a 2:1 drawing in the same box is 1 x 0.5 on the bottom", J(fitCard(rect, 2, "xMidYMax meet")) === J({ x: 0, y: 0.25, w: 1, h: 0.5 }), J(fitCard(rect, 2, "xMidYMax meet")));
check("a 1:4 drawing is 0.5 x 2, centred", J(fitCard(rect, 0.25, "xMidYMax meet")) === J({ x: 0, y: 1, w: 0.5, h: 2 }), J(fitCard(rect, 0.25, "xMidYMax meet")));
check("\"none\" (a cut drawing, already its own size) fills the box", J(fitCard(rect, 1, "none")) === J({ x: 0, y: 1, w: 1, h: 2 }) && J(fitCard(rect, 3)) === J({ x: 0, y: 1, w: 1, h: 2 }));

console.log(`${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
