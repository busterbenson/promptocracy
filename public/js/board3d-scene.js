// The 3D board's mapping, pure (no DOM, no WebGL, no network): the SAME /api/board reply the SVG renderer draws (public/js/board.js sceneSVG) -> the list of things a 3D scene holds.
// Level 1 is a second renderer of the same board: no rule, no server change, no new mechanic. What sceneSVG leaves out, this leaves out: only the ground level (z = 0),
// nobody inside a building (public/js/inside.js), uncharted ground is fog and never a block.
//
// World: one tile is one unit. East (x) is +X, north (y) is -Z, up is +Y. A tile (x, y) covers X in [x, x+1] and Z in [-y-1, -y]; its top is Y = 0. The default camera
// looks from the south-west, so a smaller x + y is nearer, as in 2D.
// Pictures are the existing flat art, stood upright on a ground point. A picture's size is the 2D board's size in the 2D board's units (px of the drawing, where one tile's diagonal
// is 2 * HW), turned to tiles by WORLD_PER_PX, so a piece is as tall next to a tile here as it is there.
import { TRACED, CANVAS, HEIGHT, FIT, HALF_WIDTH, MID } from "./pieces-data.js";
import { HW, HH, structureArt, structureMarker, creatureArtPlace, creatureZ, cutHref, CREATURE_PIECES } from "./pieces.js";
import { insideOf } from "./inside.js";
import { ART_ADDR, storedCut } from "./art-addr.js";

/** Tiles per drawing unit: a tile's diagonal is 2 * HW units on the 2D board and the square root of 2 tiles in the world. */
export const WORLD_PER_PX = Math.SQRT2 / (2 * HW);
/** A block's depth below the tile's top, in tiles (the 2D slab is DEPTH = 9 units, about a quarter). */
export const SLAB = 0.28;
const PIECE_SCALE = 1.1, PAD = 1.12;
const K = (x, y) => x + "," + y;

// 2D screen <-> ground, the inverse of board.js P(): the 2D view's centre sits 10 units above the tile it is on (centerOnMe puts the piece a little below the middle).
/** [cx, cy] of the 2D view that has the ground point (x, y) at its middle. */
export const viewOfGround = (x, y) => [(x - y) * HW, -(x + y) * HH - 10];
/** The ground point {x, y} at the middle of a 2D view centred on (cx, cy). */
export function groundOfView(cx, cy) { const a = cx / HW, b = -(cy + 10) / HH; return { x: (a + b) / 2, y: (b - a) / 2 }; }
/** World X, Z of the centre of tile (x, y). */
export const worldOfTile = (x, y) => ({ x: x + 0.5, z: -(y + 0.5) });
/** The tile {x, y} under world X, Z. */
export const tileAtWorld = (X, Z) => ({ x: Math.floor(X), y: Math.floor(-Z) });
/** Where a picture of the given aspect (width / height) goes on its card's box { l, r, b, t }: { x, y, w, h } (its centre and size), as the SVG's preserveAspectRatio
 *  places it. "xMidYMax meet" (a drawing not cut yet) keeps its shape inside the box, centred, standing on the box's bottom; anything else ("none", a cut drawing sized
 *  to its own box) fills the box. */
export function fitCard(rect, aspect, fit = "none") {
  const bw = rect.r - rect.l, bh = rect.t - rect.b, cx = (rect.l + rect.r) / 2;
  if (fit !== "xMidYMax meet" || !(aspect > 0)) return { x: cx, y: rect.b + bh / 2, w: bw, h: bh };
  const w = Math.min(bw, bh * aspect), h = w / aspect;
  return { x: cx, y: rect.b + h / 2, w, h };
}

// A figure of the traced art (a piece, the Blob): the box its picture covers, relative to its feet, in drawing units, from what pieceSVG draws (the floor point, HEIGHT x FIT tall,
// HALF_WIDTH wide, MID is the middle of its painted height), padded a little so no edge of it is cut. A dead piece lies on its side (pieceSVG turns it 90 degrees).
function figureBox(key, state) {
  const u = HEIGHT / CANVAS.tall * (FIT[key] || 1), hw = (HALF_WIDTH[key] || 150) * u * PAD, hh = HEIGHT * (FIT[key] || 1) / 2 * PAD, mid = (MID[key] || -hh / u) * u;
  let pts = [[-hw, mid - hh], [hw, mid - hh], [hw, mid + hh], [-hw, mid + hh]];
  if (state === "dead") pts = pts.map(([x, y]) => [-y, x - 3]);
  const s = PIECE_SCALE, xs = pts.map((p) => p[0] * s), ys = pts.map((p) => p[1] * s);
  return { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) };
}
// A picture's box in drawing units (x, y from its top left, relative to its ground point) -> the rect it covers across (l..r, camera right) and up (b..t) in tiles.
const rectOf = ({ x, y, w, h }) => ({ l: x * WORLD_PER_PX, r: (x + w) * WORLD_PER_PX, t: -y * WORLD_PER_PX, b: -(y + h) * WORLD_PER_PX });
const sizeOf = (r) => ({ width: r.r - r.l, height: r.t - r.b });
const pieceKey = (p) => (p.state === "ghost" ? "ghost" : TRACED[p.shape] ? p.shape : "pawn");

const ring = (charted, r) => {
  const out = new Set();
  for (const k of charted) {
    const [x, y] = k.split(",").map(Number);
    for (let dx = -r; dx <= r; dx++) for (let dy = -r; dy <= r; dy++) if (!charted.has(K(x + dx, y + dy))) out.add(K(x + dx, y + dy));
  }
  return out;
};

/**
 * The scene of a /api/board reply. `me` (the viewer's colour key) is accepted for parity with sceneSVG and changes nothing today.
 * Returns { tiles, fog, rims, billboards, bounds }:
 *   tiles      [{ x, y, art, name }]             a block per charted ground tile; `art` is the tile entry's drawing address or null
 *   fog        [{ x, y, level }]                 uncharted ground within 2 tiles of the island: level 1 next to it, 2 beyond
 *   rims       [{ x, y, hex }]                   a ring in a piece's colour on its tile
 *   billboards [{ kind, id, tile, foot, rect, width, height, layer, on, ... }]   an upright picture each:
 *        kind "structure" | "creature" | "piece"; `foot` {x, y} the ground point it stands on, in tiles (a structure: the footprint's centre); `rect` {l, r, b, t} the picture's extent
 *        across and up from that point; `tile` the tile a tap on it means (a structure: one of its footprint's); `layer` the order of what shares a ground point (a piece on a
 *        structure is in front of it); `on` the structure id a piece or creature stands on; plus ONE of `image` {href} (a drawing), `piece` {shape, color, mirrored, state, key, box}
 *        (traced art, drawn from pieceSVG) or `marker` {letter, r, cy} (a plate with a letter: a structure or creature with no drawing); `shadow` the contact shadow's radius in tiles
 *        (creatures and pieces only); `zmark` {x, y} where a resting creature's z goes.
 */
// eslint-disable-next-line no-unused-vars
export function scene3D(board, { me = null } = {}) {
  const land = (board.tiles || []).filter((t) => t.z === 0), structures = (board.structures || []).filter((o) => o.at.z === 0);
  const charted = new Set(land.map((t) => K(t.x, t.y)));
  const tiles = land.map((t) => ({ x: t.x, y: t.y, art: typeof t.art === "string" && ART_ADDR.test(t.art) ? t.art : null, name: t.name || null }));
  const r1 = ring(charted, 1), r2 = ring(charted, 2);
  const fog = [...r2].map((k) => { const [x, y] = k.split(",").map(Number); return { x, y, level: r1.has(k) ? 1 : 2 }; });

  const billboards = [], layerAt = new Map();
  const onStructure = (at) => structures.find((o) => at.x >= o.at.x && at.x < o.at.x + o.w && at.y >= o.at.y && at.y < o.at.y + o.h) || null;
  const take = (key, on) => { const n = layerAt.get(key) || 0; layerAt.set(key, n + 1); return n + (on ? 1 : 0); };

  for (const o of structures) {
    const cx = (o.w - o.h) / 2 * HW, cy = -(o.w + o.h) / 2 * HH;   // the footprint's centre, relative to the front corner the 2D art is placed from
    const a = structureArt(o), m = structureMarker(o);
    const b = {
      kind: "structure", id: o.id, name: o.name, foot: { x: o.at.x + o.w / 2, y: o.at.y + o.h / 2 }, footprint: { x: o.at.x, y: o.at.y, w: o.w, h: o.h },
      tile: { x: o.at.x + Math.floor((o.w - 1) / 2), y: o.at.y + Math.floor((o.h - 1) / 2) }, layer: 0, on: null,
    };
    if (a) { b.rect = rectOf({ x: a.x - cx, y: a.y - cy, w: a.w, h: a.h }); b.image = { href: (storedCut(o) || { href: cutHref(o.art) }).href, fit: a.fit, art: o.art }; }
    else {
      const letter = String(o.entry || o.kind || o.name || "?").trim().charAt(0).toUpperCase() || "?", r = m.r;
      b.rect = rectOf({ x: -r * 1.05, y: -2 * r - 2, w: r * 2.1, h: 2 * r + 2 + r * 0.47 });
      b.marker = { letter, r, cy: -r - 2 };
    }
    layerAt.set(K(o.at.x + Math.floor((o.w - 1) / 2), o.at.y + Math.floor((o.h - 1) / 2)), 1);
    billboards.push({ ...b, ...sizeOf(b.rect) });
  }

  const rims = [];
  const standing = (at) => at.z === 0 && !insideOf({ at }, structures);
  for (const c of (board.creatures || []).filter((q) => standing(q.at))) {
    const on = onStructure(c.at), foot = { x: c.at.x + 0.5, y: c.at.y + 0.5 }, tkey = K(c.at.x, c.at.y);
    const art = creatureArtPlace(c), traced = CREATURE_PIECES.includes(String(c.name || "").trim().toLowerCase()) ? String(c.name).trim().toLowerCase() : null;
    const b = { kind: "creature", id: c.id, name: c.name, foot, tile: { x: c.at.x, y: c.at.y }, layer: take(tkey, !!on), on: on ? on.id : null };
    if (art) {
      b.rect = rectOf(art); b.image = { href: art.href, fit: art.fit, art: c.art }; b.shadow = art.rx * 1.25 * WORLD_PER_PX;
    } else if (traced) {
      const box = figureBox(traced, "living"); b.rect = rectOf(box); b.piece = { shape: traced, color: null, mirrored: false, state: "living", key: traced, box, creature: true }; b.shadow = (HALF_WIDTH[traced] || 150) * HEIGHT / CANVAS.tall * (FIT[traced] || 1) * PIECE_SCALE * 1.25 * WORLD_PER_PX;
    } else {
      const letter = String(c.entry || c.kind || "C").charAt(0), box = { x: -11, y: -24, w: 22, h: 22 };
      b.rect = rectOf(box); b.marker = { letter, r: 11, cy: -13 }; b.shadow = 11 * 1.25 * WORLD_PER_PX;
    }
    if (c.resting) { const z = creatureZ(c); b.zmark = { x: z.x * WORLD_PER_PX, y: -z.y * WORLD_PER_PX }; }
    billboards.push({ ...b, ...sizeOf(b.rect) });
  }
  for (const p of (board.pieces || []).filter((q) => standing(q.at))) {
    const on = onStructure(p.at), key = pieceKey(p), box = figureBox(key, p.state === "dead" ? "dead" : "living");
    const b = {
      kind: "piece", id: p.color.key, name: p.name, foot: { x: p.at.x + 0.5, y: p.at.y + 0.5 }, tile: { x: p.at.x, y: p.at.y }, layer: take(K(p.at.x, p.at.y), !!on), on: on ? on.id : null,
      rect: rectOf(box), piece: { shape: p.shape, color: p.color, mirrored: !!p.mirrored, state: p.state || "living", key, box },
      shadow: (HALF_WIDTH[key] || 150) * HEIGHT / CANVAS.tall * (FIT[key] || 1) * PIECE_SCALE * 1.25 * WORLD_PER_PX,
    };
    billboards.push({ ...b, ...sizeOf(b.rect) });
    rims.push({ x: p.at.x, y: p.at.y, hex: p.color.hex });
  }

  // the island's extent in tiles, and the tallest picture: the view that takes it all in
  let minX = 1e9, minY = 1e9, maxX = -1e9, maxY = -1e9;
  for (const t of tiles) { minX = Math.min(minX, t.x); minY = Math.min(minY, t.y); maxX = Math.max(maxX, t.x + 1); maxY = Math.max(maxY, t.y + 1); }
  if (!tiles.length) minX = minY = maxX = maxY = 0;
  return { tiles, fog, rims, billboards, bounds: { minX, minY, maxX, maxY, tall: billboards.reduce((m, b) => Math.max(m, b.rect.t), 0) } };
}
