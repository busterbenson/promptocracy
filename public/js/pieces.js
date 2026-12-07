// The traced pieces, recolored per player and grounded on a tile. Shared by the board and the join page.
//   pieceSVG({ shape, color, scale, mirrored, clip })  markup for one piece whose FEET are at (0, 0)
//   creatureSVG(creature)                             the piece for a creature on the board, or null when it has none
// A shape is drawn once, in its own source colors (pieces-data.js). recolor() swaps every fill that belongs to the
// shape's main / shade / tint / deep / glass family for the player color's matching step; a fill slightly off its family
// keeps that offset, so the shading survives. A shape's FIXED fills (an eye's highlight) never change. Ink fills follow
// the page's --outline.
import { TRACED, ROLES, FIXED, CANVAS, HEIGHT, FIT, HALF_WIDTH, MID } from "./pieces-data.js";
import { alphaMask, cutPage, opaqueBottom } from "./cutout.js";
import { floorEllipse } from "./floor-ellipse.js";
import { ART_ADDR, storedCut } from "./art-addr.js";
import { SIZE_CLASSES, sizeClassOf, CREATURE_CLASS_TALL, STRUCTURE_CLASS_TALL, CLASS_MAX_ASPECT, CLASS_FOOTPRINT, classFootprint, classesForSize, fitClass } from "./size-class.js";

export const HW = 28, HH = HW * Math.sin(42 * Math.PI / 180), DEPTH = 9;   // a tile: half width, half height, slab depth

const h2r = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const r2h = (r) => "#" + r.map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, "0")).join("").toUpperCase();
// b weighted w: each channel a*(1-w) + b*w. Glass (a visor) is the player's tint, most of the way to white.
const mixw = (a, b, w) => { const x = h2r(a), y = h2r(b); return r2h(x.map((v, i) => v * (1 - w) + y[i] * w)); };
const ROLE_TOL = 40, INK = h2r("#18202B"), INK_EXACT = 14, GLASS_TO_WHITE = 0.68;
const cache = new Map();

/** The steps a player color gives each role. */
export const targets = (color) => {
  const main = color.main || color.hex;
  return { main, shade: color.shade, tint: color.tint, deep: color.deep, glass: mixw(color.tint, "#FFFFFF", GLASS_TO_WHITE) };
};

// No color: the shape's own colors (a creature's), with only the ink following the page.
export function recolor(shape, color) {
  const t = TRACED[shape] || TRACED.pawn;
  const ck = shape + "|" + (color ? [color.main || color.hex, color.shade, color.tint, color.deep].join("|") : "");
  if (cache.has(ck)) return cache.get(ck);
  const roles = color ? ROLES[shape] || ROLES.pawn : {};
  const fixed = new Set(FIXED[shape] || []);
  const tgt = color ? targets(color) : {};
  const body = t.body.replace(/fill="(#[0-9A-Fa-f]{6})"/g, (m, hex) => {
    if (fixed.has(hex.toUpperCase())) return m;
    const f = h2r(hex);
    let best = null, bd = 1e9;
    for (const [role, src] of Object.entries(roles)) {
      const s = h2r(src), d = Math.hypot(f[0] - s[0], f[1] - s[1], f[2] - s[2]);
      if (d < bd) { bd = d; best = [role, s]; }
    }
    const di = Math.hypot(f[0] - INK[0], f[1] - INK[1], f[2] - INK[2]);
    if (di < bd) return di <= INK_EXACT ? 'style="fill:var(--outline)"' : m;
    if (!best || bd > ROLE_TOL) return m;
    const to = h2r(tgt[best[0]] || tgt.main);
    return 'fill="' + r2h(to.map((v, i) => v + (f[i] - best[1][i]))) + '"';
  });
  cache.set(ck, body);
  return body;
}

// The shadow gradients and the tile clip every piece refers to, defined once per page.
export function ensureDefs() {
  if (document.getElementById("piece-defs")) return;
  const d = document.createElement("div");
  d.id = "piece-defs";
  d.setAttribute("aria-hidden", "true");
  d.innerHTML = `<svg width="0" height="0" style="position:absolute" focusable="false"><defs>
<radialGradient id="gContact"><stop offset="0" stop-color="#000" stop-opacity=".55"/><stop offset=".6" stop-color="#000" stop-opacity=".42"/><stop offset="1" stop-color="#000" stop-opacity="0"/></radialGradient>
<radialGradient id="gAO"><stop offset="0" stop-color="#000" stop-opacity=".34"/><stop offset=".5" stop-color="#000" stop-opacity=".18"/><stop offset="1" stop-color="#000" stop-opacity="0"/></radialGradient>
<clipPath id="tt" clipPathUnits="userSpaceOnUse"><polygon points="-27.5,0 0,-17.8 27.5,0 0,17.8"/></clipPath>
</defs></svg>`;
  document.body.prepend(d);
}

// One piece standing on (0, FOOT_DROP): a shadow under it (clipped to the tile top), then the art. Every shape is on the
// same canvas standing on CANVAS.x, CANVAS.y (the centre of its floor ellipse, fitted to its art: FOOTPRINT) and is
// HEIGHT times its FIT tall, so that point goes on the same spot for all of them. On a tile (`clip`) that spot is the tile
// centre (FOOT_DROP 0: the ellipse's centre is the tile's, Buster 11-22); off a tile (a thumbnail, a pill) it is (0, 0). The shadow follows the figure's width: a soft one a little wider than the figure, and a
// dark core, both centred under its feet. `mirrored` turns the art to face the other way around that point.
// `part`: "shadow" or "art" alone, for a board that draws every shadow first and every piece after, so no shadow ever
// paints over a piece (its own, or a neighbour's feet that reach past its tile); both, shadow first, by default.
// Not offered a shape that does not exist: it is a pawn.
export const SHADOW = { soft: 1.25, core: .5 };   // each ellipse's half width, as a share of the figure's half width
export const FOOT_DROP = 0;                       // board units below the tile centre; 0 = the floor ellipse is centred on the tile
// A Ghost (rule 604.2): the Ghost piece in the player's colour, in place of their own. The dead lie where they fell (rule 603.1):
// the same piece, on its side. `state`: "living" (default), "dead" or "ghost".
export function pieceSVG({ shape, color, scale = 1.1, mirrored = false, clip = true, drop = clip ? FOOT_DROP : 0, part = "", state = "living" }) {
  const key = state === "ghost" ? "ghost" : TRACED[shape] ? shape : "pawn";
  const u = HEIGHT / CANVAS.tall * (FIT[key] || 1), half = (HALF_WIDTH[key] || 150) * u, k = HH / HW;
  const e = (cy, w, fill) => `<ellipse cx="0" cy="${cy.toFixed(2)}" rx="${(half * w).toFixed(2)}" ry="${(half * w * k).toFixed(2)}" fill="url(#${fill})"/>`;
  const shadow = e(0, SHADOW.soft, "gAO") + e(0, SHADOW.core, "gContact");
  const art = `<svg x="${(-CANVAS.x * u).toFixed(2)}" y="${(-CANVAS.y * u).toFixed(2)}" width="${(CANVAS.w * u).toFixed(2)}" height="${(CANVAS.h * u).toFixed(2)}" viewBox="0 0 ${CANVAS.w} ${CANVAS.h}" overflow="visible">${recolor(key, color)}</svg>`;
  const flip = mirrored ? ' transform="scale(-1,1)"' : "";
  const at = `${drop ? `translate(0,${drop}) ` : ""}scale(${scale})`;
  const under = `<g${clip ? ' clip-path="url(#tt)"' : ""}><g transform="${at}">${shadow}</g></g>`, over = state === "dead" ? `<g transform="${at}"><g transform="translate(0,-3) rotate(90)" opacity=".85"><g${flip}>${art}</g></g></g>` : `<g transform="${at}"><g${flip}>${art}</g></g>`;
  return part === "shadow" ? under : part === "art" ? over : under + over;
}

// A creature on the board: the piece its catalog entry is named for (the Blob), in its own colors, standing like a player's
// piece. A creature with no piece of its own gets null, and the board draws it the way it already does.
export const CREATURE_PIECES = Object.freeze(Object.keys(TRACED).filter((k) => !ROLES[k]));
export function creatureSVG(c, { scale = 1.1, part = "" } = {}) {
  const key = String((c && c.name) || "").trim().toLowerCase();
  return CREATURE_PIECES.includes(key) ? pieceSVG({ shape: key, color: null, scale, part }) : null;
}

// Items a rule has drawn on a player's avatar (rule 701.1; capability avatar-marks): `marks` is /api/board's [{entry, name, art, cut}] of a piece, at most 3. Each is a small badge of the item's drawing, in a row
// that runs left from the box's right edge: `box` = {x, y, s} is the first badge's left edge, bottom edge and side, in the units of the SVG it is drawn in. A drawing still showing its white page carries
// data-art, so cutBoardArt cuts it and redraws the board like a creature's; an entry with no drawing gets a ring and its first letter.
// @rule 701.1
export function markImagesSVG(marks, { x, y, s }) {
  const list = (Array.isArray(marks) ? marks : []).slice(0, 3);
  if (!list.length) return "";
  const esc = (t) => String(t).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const f = (n) => n.toFixed(2);
  const one = (m, i) => {
    const left = x - i * s * 0.9, top = y - s;
    if (typeof m.art !== "string" || !ART_ADDR.test(m.art)) return `<g class="mark"><circle cx="${f(left + s / 2)}" cy="${f(top + s / 2)}" r="${f(s / 2)}" class="mark-ring"/><text x="${f(left + s / 2)}" y="${f(top + s * 0.68)}" text-anchor="middle" class="mark-letter" style="font-size:${f(s * 0.6)}px">${esc(String(m.name || m.entry || "?").charAt(0))}</text></g>`;
    const { href } = stanceOf(m);
    return `<image class="cart-img mark-img" data-art="${m.art}" href="${href || m.art}" x="${f(left)}" y="${f(top)}" width="${f(s)}" height="${f(s)}" preserveAspectRatio="xMidYMax meet"/>`;
  };
  return `<g class="avatar-marks" role="img" aria-label="${esc("Carrying " + list.map((m) => m.name || m.entry).join(", "))}">${list.map(one).join("")}</g>`;
}
/** Where a row of `n` badges goes in a box from `left` to `right`: the first badge's left edge, the bottom edge and the side, the side shrunk so the whole row (a badge every 90 percent of its side, running left from the right edge) stays inside. @rule 701.1 */
export function markRowBox(n, { left, right, bottom, max }) {
  const k = Math.min(Math.max(n, 1), 3), s = Math.min(max, (right - left) / (1 + 0.9 * (k - 1)));
  return { x: right - s, y: bottom, s };
}
/** The marks of a piece standing on the board (feet at 0, 0, drawn at `scale`): about 40 percent of the piece's width, at its bottom right, below its face, and never wider than the piece. @rule 701.1 */
export function pieceMarksSVG({ shape, marks, scale = 1.1 }) {
  if (!marks || !marks.length) return "";
  const key = TRACED[shape] ? shape : "pawn", half = HALF_WIDTH[key] * (HEIGHT / CANVAS.tall * (FIT[key] || 1)) * scale;
  return markImagesSVG(marks, markRowBox(marks.length, { left: -half, right: half, bottom: 2, max: half * 0.8 }));
}
/** The marks on a card's avatar: `mid` is the viewBox's centre (people.js mini), the box is its 44 wide, 50 high, and the row stays inside it. @rule 701.1 */
export function cardMarksSVG(marks, mid) {
  if (!marks || !marks.length) return "";
  return markImagesSVG(marks, markRowBox(marks.length, { left: -21, right: 21, bottom: mid + 24, max: 17 }));
}

// A creature with no traced piece but a drawing in the catalog (rule 701.1): the drawing, a small upright figure standing on the tile, its feet on the tile's centre, with
// the shadow a piece has. `art` is an address the Worker serves (only that is ever drawn). `part` as in pieceSVG; null when the creature has no drawing to draw.
/** What a board thing is drawn from: its stored cut-out and stance when the API sent them (the same for a creature, a structure or anything later), else
 *  what this page cut itself (cutArt), else nothing yet. `stored` = no blob is ever made for it. */
function stanceOf(o) {
  const sc = storedCut(o);
  return sc ? { st: sc.stance, href: sc.href, stored: true } : { st: STANCE.get(o.art), href: cutHref(o.art), stored: false };
}
// The size classes (public/js/size-class.js): the entry's `art.scale`, sent by /api/board as `scale`.
export { SIZE_CLASSES, sizeClassOf, CREATURE_CLASS_TALL, STRUCTURE_CLASS_TALL, CLASS_MAX_ASPECT, CLASS_FOOTPRINT, classFootprint, classesForSize, fitClass };
export function creatureArtSVG(c, { part = "" } = {}) {
  if (!c || typeof c.art !== "string" || !ART_ADDR.test(c.art)) return null;
  const k = HH / HW, { st, href } = stanceOf(c);
  if (!st) {   // not cut yet (or cannot be): the drawing as served, its bottom on the tile's centre
    const side = HEIGHT * 1.35, half = side * 0.3;
    const e = (w, fill) => `<ellipse cx="0" cy="0" rx="${(half * w).toFixed(2)}" ry="${(half * w * k).toFixed(2)}" fill="url(#${fill})"/>`;
    const under = `<g clip-path="url(#tt)">${e(SHADOW.soft, "gAO")}${e(SHADOW.core, "gContact")}</g>`;
    const over = `<image class="cart-img" data-art="${c.art}" href="${href}" x="${(-side / 2).toFixed(2)}" y="${(-side + 2).toFixed(2)}" width="${side.toFixed(2)}" height="${side.toFixed(2)}" preserveAspectRatio="xMidYMax meet"/>`;
    return part === "shadow" ? under : part === "art" ? over : under + over;
  }
  // Cut: the floor ellipse's centre on the tile's centre, like a player's piece (FOOT_DROP 0), sized so that ellipse is about as
  // wide as a sitting piece's (CREATURE_RX) and the figure no taller than CREATURE_TALL.
  const u = creatureScale(c, st), rx = st.rx * u;
  const e = (w, fill) => `<ellipse cx="0" cy="0" rx="${(rx * w).toFixed(2)}" ry="${(rx * w * k).toFixed(2)}" fill="url(#${fill})"/>`;
  const under = `<g clip-path="url(#tt)">${e(SHADOW.soft, "gAO")}${e(SHADOW.core, "gContact")}</g>`;
  const over = `<image class="cart-img" data-art="${c.art}" href="${href}" x="${(-st.cx * u).toFixed(2)}" y="${(-st.cy * u).toFixed(2)}" width="${(st.w * u).toFixed(2)}" height="${(st.h * u).toFixed(2)}" preserveAspectRatio="none"/>`;
  return part === "shadow" ? under : part === "art" ? over : under + over;
}
/** Where the top of a creature's cut drawing is, relative to its tile's centre (negative = above it), or null while it has no cut drawing: the fitted view takes it in. */
export function creatureArtTop(c) {
  const st = c && stanceOf(c).st;
  return st ? -st.cy * creatureScale(c, st) : null;
}
/** Where a resting creature's z goes: by its figure's top right once its drawing is cut, else where it always was. */
export function creatureZ(c) {
  const st = c && stanceOf(c).st;
  if (!st) return { x: 12, y: -26 };
  const u = creatureScale(c, st);
  return { x: Math.min(st.rx * u + 2, 14), y: -(st.cy - st.top) * u - 1 };
}
// A creature drawing's floor ellipse half width on the board: a sitting piece's (the frog's is about 15); and its tallest figure, a little over a piece's.
export const CREATURE_RX = 14, CREATURE_TALL = HEIGHT * 1.2;
/** How much a creature's cut picture is scaled (board units per picture pixel): by its floor ellipse and a tallest figure as it always was, or, when its entry has a
 *  size class, so that the figure from its top to its front foot is exactly the class's height (never wider than CLASS_MAX_ASPECT times that). */
export function creatureScale(c, st) {
  const cls = sizeClassOf(c && c.scale);
  if (!cls) return Math.min(CREATURE_RX / st.rx, CREATURE_TALL / (st.front - st.top));
  const tall = HEIGHT * CREATURE_CLASS_TALL[cls];
  return Math.min(tall / (st.front - st.top), tall * CLASS_MAX_ASPECT / st.w);
}

// A structure's drawing standing on its footprint (rule 701.5), drawn at the structure's front corner: as wide as the footprint, its
// base on that corner, like a piece on its tile. null when the structure has no drawing to draw.
export function structureArtSVG(o) {
  const at = structureArt(o);
  return at && `<image class="sart-img" data-art="${o.art}" href="${stanceOf(o).href}" x="${at.x.toFixed(2)}" y="${at.y.toFixed(2)}" width="${at.w.toFixed(2)}" height="${at.h.toFixed(2)}" preserveAspectRatio="${at.fit}"/>`;
}
// A structure with no drawing (a Flower, the Chest: an entry nobody has drawn yet) is a neutral marker standing on its footprint, the board's version of the
// card's `.arttile`: a plate carrying the first letter of its entry (the same letter the card's tile shows) on a floor ellipse, sized to the footprint. Cut and stance code never sees it (no `.sart-img`).
/** { r, cx, cy, top } of the marker, relative to the structure's front corner: the plate's radius and centre, and the top of it. */
export function structureMarker(o) {
  const r = 8 + 3 * (o.w + o.h), cx = (o.w - o.h) / 2 * HW, floor = -(o.w + o.h) / 2 * HH;
  return { r, cx, cy: floor - r - 2, floor, top: floor - 2 * r - 2 };
}
export function structureMarkerSVG(o) {
  const m = structureMarker(o), letter = String(o.entry || o.kind || o.name || "?").trim().charAt(0).toUpperCase() || "?";
  const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
  return `<g class="smark"><ellipse class="smark-floor" cx="${m.cx.toFixed(1)}" cy="${m.floor.toFixed(1)}" rx="${(m.r * 1.05).toFixed(1)}" ry="${(m.r * .45).toFixed(1)}"/><circle class="smark-plate" cx="${m.cx.toFixed(1)}" cy="${m.cy.toFixed(1)}" r="${m.r}"/><text class="smark-letter" x="${m.cx.toFixed(1)}" y="${(m.cy + m.r * .38).toFixed(1)}" text-anchor="middle" style="font-size:${(m.r * 1.1).toFixed(1)}px">${esc(letter)}</text></g>`;
}
/** Where a structure's picture goes, relative to its front corner: { x, y, w, h, fit }, or null with no drawing. Cut, its floor
 *  ellipse is centred on the footprint's centre and its base is sized to span STRUCTURE_FILL of the footprint's width (the whole picture is held to that, below) (the House, Buster
 *  2026-11-28: "feels more like a 1x2 house than a 2x2 house"); before the cut, the whole picture is as wide as that too; and no cut picture is ever wider than STRUCTURE_FILL of the footprint (structureScale). */
export const STRUCTURE_FILL = 0.92;
// The most a cut structure's picture may span, in footprint widths: across, and from its top to its front edge. Sizing by the floor ellipse alone
// fits a thing that stands on a wide base (a house, a chest); a thin one (a flower's stem, a lamppost) has a floor ellipse a few pixels wide, and
// filling the footprint with THAT blew a 1x1 Flower up to about 7 footprints wide over half the board (Buster, 2026-12-02). The House (1.04 wide,
// 1.09 tall) and the Chest (0.99, 0.99) are under both caps, so they draw as before.
export const STRUCTURE_MAX_WIDE = 1.2, STRUCTURE_MAX_TALL = 1.5;
/** How much a structure's cut picture is scaled: by its floor ellipse and the two caps as above, or, when its entry has a size class, so that the figure from its top
 *  to its front edge is exactly the class's height in TILE widths (an absolute height, whatever the footprint is; never wider than CLASS_MAX_ASPECT times that).
 *  Either way the whole picture is held inside its footprint: never wider than STRUCTURE_FILL of the footprint's width (Buster 2026-12-02: "the house looks like it goes
 *  a little over 4x4"), scaled down when its class height or its floor ellipse would make it wider. */
export function structureScale(o, st, wide) {
  const fit = wide * STRUCTURE_FILL / st.w;
  const cls = sizeClassOf(o && o.scale);
  if (!cls) return Math.min(wide * STRUCTURE_FILL / (2 * st.rx), wide * STRUCTURE_MAX_WIDE / st.w, wide * STRUCTURE_MAX_TALL / (st.front - st.top), fit);
  const tall = 2 * HW * STRUCTURE_CLASS_TALL[cls];   // a tile's width, not `wide` (the entry's own footprint): one class is one height at every footprint
  return Math.min(tall / (st.front - st.top), tall * CLASS_MAX_ASPECT / st.w, fit);
}
export function structureArt(o) {
  if (!o || typeof o.art !== "string" || !ART_ADDR.test(o.art)) return null;
  const wide = (o.w + o.h) * HW, { st } = stanceOf(o);
  if (!st) { const fw = wide * STRUCTURE_FILL; return { x: -fw / 2, y: -fw * 2 + 1, w: fw, h: fw * 2, fit: "xMidYMax meet" }; }   // before the cut: the whole picture, inside the footprint as the cut one is
  const u = structureScale(o, st, wide),
    cx = (o.w - o.h) / 2 * HW, cy = -(o.w + o.h) / 2 * HH;   // the footprint's centre
  return { x: cx - st.cx * u, y: cy - st.cy * u, w: st.w * u, h: st.h * u, fit: "none" };
}

// The drawing without its white page (public/js/cutout.js), made once per drawing in the browser and kept for the page's life. The
// board first draws the drawing as served, then swaps in the cut one; a redraw after that uses the cut one straight away (cutHref).
// A drawing that cannot be cut (no canvas, a failed fetch) stays as served. The cut also drops the empty page below the figure, so
// a creature's feet and a structure's base stand on the ground instead of floating where the page's bottom edge was; the picture
// keeps its width, so the board draws it at the same size.
const CUT = new Map(), CUTTING = new Map(), STANCE = new Map();   // STANCE: the cut picture's size and floor ellipse, in its pixels
const CUT_SIZE = 384;   // the board shows a drawing at well under this, even zoomed in
/** The address to draw for a drawing: its cut picture once made, else the drawing as served. */
export function cutHref(addr) { return CUT.get(addr) || addr; }
function cutArt(addr) {
  if (!CUTTING.has(addr)) CUTTING.set(addr, (async () => {
    try {
      const bmp = await createImageBitmap(await (await fetch(addr)).blob());
      const k = Math.min(1, CUT_SIZE / Math.max(bmp.width, bmp.height)), w = Math.round(bmp.width * k), h = Math.round(bmp.height * k);
      const cv = Object.assign(document.createElement("canvas"), { width: w, height: h }), cx = cv.getContext("2d", { willReadFrequently: true });
      cx.drawImage(bmp, 0, 0, w, h);
      const img = cx.getImageData(0, 0, w, h);
      if (!cutPage(img)) return null;   // no page at its edges: nothing to take off
      cx.putImageData(img, 0, 0);
      let out = cv;
      const bottom = opaqueBottom(img);
      const fl = floorEllipse(alphaMask(img), w, h);
      if (bottom >= 0 && bottom < h - 1) {
        out = Object.assign(document.createElement("canvas"), { width: w, height: bottom + 1 });
        out.getContext("2d").drawImage(cv, 0, 0);
      }
      const blob = await new Promise((r) => out.toBlob(r, "image/png"));
      if (!blob) return null;
      const url = URL.createObjectURL(blob);
      CUT.set(addr, url);
      if (fl) STANCE.set(addr, { w, h: out.height, cx: fl.cx, cy: fl.cy, rx: fl.rx, top: fl.top, front: fl.front });
      return url;
    } catch { return null; }
  })());
  return CUTTING.get(addr);
}
/** After the board's markup is in the page: cut each creature or structure drawing still showing its page. When a cut is new,
 *  `redraw` is called once, so the board draws the cut pictures where their floor ellipses say (the sizes change with the cut). */
export function cutBoardArt(root, redraw = null) {
  const pending = [];
  for (const el of root.querySelectorAll("image.cart-img[data-art], image.sart-img[data-art]")) {
    const addr = el.getAttribute("data-art");
    if (el.getAttribute("href") !== addr || CUT.has(addr)) continue;
    pending.push(cutArt(addr).then((url) => { if (url && el.isConnected && el.getAttribute("href") === addr) el.setAttribute("href", url); return url; }));
  }
  if (pending.length && redraw) Promise.all(pending).then((urls) => { if (urls.some(Boolean)) redraw(); });
}

// A creature's board piece as a picture for a card (the catalog card, the Makes card): the same traced art the board draws, standing on
// nothing, cropped to the figure. For a creature with no saved drawing; null when it has no piece (looked up by name, any case).
// @rule 701.1
export function creatureThumb(name) {
  const key = String(name || "").trim().toLowerCase();
  if (!CREATURE_PIECES.includes(key)) return null;
  ensureDefs();
  // A square box centred on the figure as painted: its half width (HALF_WIDTH) and height (HEIGHT x FIT) are the board's own numbers, and MID is the
  // middle of its painted height, in canvas units from the foot point. The figure reaches below its foot point, so the box is centred on MID, not anchored on the feet.
  const u = HEIGHT / CANVAS.tall * (FIT[key] || 1), hw = (HALF_WIDTH[key] || 150) * u, hh = HEIGHT * (FIT[key] || 1) / 2, mid = (MID[key] || -hh / u) * u;
  const side = 2 * Math.max(hw, hh) / 0.8;   // 10% of room round the figure on each side
  return `<svg class="piecethumb" viewBox="${(-side / 2).toFixed(2)} ${(mid - side / 2).toFixed(2)} ${side.toFixed(2)} ${side.toFixed(2)}" role="img" aria-label="${key.charAt(0).toUpperCase() + key.slice(1)}" focusable="false">${pieceSVG({ shape: key, color: null, scale: 1, clip: false })}</svg>`;
}

// A flat tile (for the join picker and the landing page): a charted tile at the page's colors.
export function tileSVG() {
  const D = DEPTH, l = [[-HW, 0], [0, HH], [0, HH + D], [-HW, D]], r = [[0, HH], [HW, 0], [HW, D], [0, HH + D]], top = [[-HW, 0], [0, -HH], [HW, 0], [0, HH]];
  const p = (a) => a.map((v) => v[0].toFixed(1) + "," + v[1].toFixed(1)).join(" ");
  return `<polygon points="${p(l)}" style="fill:var(--land)"/><polygon points="${p(l)}" style="fill:var(--shade-1)"/><polygon points="${p(r)}" style="fill:var(--land)"/><polygon points="${p(r)}" style="fill:var(--shade-2)"/><polygon points="${p(top)}" style="fill:var(--land);stroke:var(--tile-seam);stroke-width:1"/>`;
}
