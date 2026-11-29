// A creature's drawing without its page (rule 701.1). Every drawing is asked for "alone on a plain white background" (HOUSE in
// src/lib/art.js). Tiles and structures hide that page by filling their own diamonds with the picture; a creature stands up off its
// tile, so the board drew its whole square, page and all, as a white sticker (Pancake, Rickshaw night 4). Here the page is taken off
// before the board shows the drawing: near-white is cleared from the picture's edges inward, so white INSIDE the figure (an eye, a
// belly, a highlight) stays, and the outline's soft edge fades into what is behind it instead of leaving a pale fringe.
// Pure (no DOM): it works on an ImageData-shaped {data, width, height}, so the plain-node tests run it too.
// This ONE module is the cut for every game and every place a drawing is cut: the Worker cuts each new drawing with it when it is drawn
// (src/lib/art-cut.js, rule 801.2) and the board cuts one that has no stored cut with it in the browser (public/js/pieces.js).

import { floorEllipse } from "./floor-ellipse.js";

const PAGE_MIN = 232;   // every channel at least this bright ...
const PAGE_SPREAD = 24; // ... and this close to grey (a pale yellow is a colour, not the page). JPEG noise on the page stays inside both.

const isPage = (d, i) => {
  const r = d[i], g = d[i + 1], b = d[i + 2];
  const lo = Math.min(r, g, b), hi = Math.max(r, g, b);
  return lo >= PAGE_MIN && hi - lo <= PAGE_SPREAD;
};

// The cast shadow: a pale grey patch the model draws under a figure's base (the Unread Inbox, the Doomscroll). It is darker than the page, so the
// page flood stops at it, and left in it widens and shifts the floor ellipse. It goes only when ALL of these hold: it is neutral grey (a
// coloured puddle, like the Thermostat's melt, is the figure's), not darker than SHADOW_MIN (a grey metal figure's body is darker than a
// cast shadow, and its outline is darker still), it is joined to the page through pale grey only (so it never starts inside an outlined
// figure), and it is in the lower part of the figure (a shadow lies on the floor).
const SHADOW_MIN = 150;   // every channel at least this bright
const SHADOW_SPREAD = 14; // and this close to grey
const SHADOW_FROM = 0.25; // only below this fraction of the figure's height, measured from its top

const isShadow = (d, i) => {
  const r = d[i], g = d[i + 1], b = d[i + 2];
  const lo = Math.min(r, g, b), hi = Math.max(r, g, b);
  return lo >= SHADOW_MIN && hi - lo <= SHADOW_SPREAD;
};

/** Which pixels are the cast shadow (1 each), given the page flood. Reads only. A shadow is a PATCH: the pale grey it is made of has pale grey
 *  (or page) on all four sides of most of its pixels. The anti-aliased edge of an outline is pale grey too (the outline's colour mixed with the
 *  page), but only one pixel wide with the dark line on its other side, so it is never part of the patch and keeps its soft edge. */
function findShadow(d, w, h, page) {
  const n = w * h, out = new Uint8Array(n), cand = new Uint8Array(n), stack = new Int32Array(n);
  let top = h, bottom = -1;
  for (let p = 0; p < n; p++) if (!page[p]) { const y = (p / w) | 0; if (y < top) top = y; if (y > bottom) bottom = y; }
  if (bottom < 0) return out;
  const from = (top + Math.floor(SHADOW_FROM * (bottom - top + 1))) * w;
  for (let p = from; p < n; p++) if (!page[p] && isShadow(d, p * 4)) cand[p] = 1;
  const soft = (p) => page[p] || cand[p];   // part of the patch, or the page it lies on
  const core = new Uint8Array(n);
  for (let p = from; p < n; p++) {
    if (!cand[p]) continue;
    const x = p % w;
    if (x > 0 && x < w - 1 && p >= w && p < n - w && soft(p - 1) && soft(p + 1) && soft(p - w) && soft(p + w)) core[p] = 1;
  }
  let sp = 0;
  const grow = (p) => { if (core[p] && !out[p]) { out[p] = 1; stack[sp++] = p; } };
  const touchesPage = (p, x) => (x > 0 && page[p - 1]) || (x < w - 1 && page[p + 1]) || (p >= w && page[p - w]) || (p < n - w && page[p + w]);
  for (let p = from; p < n; p++) if (core[p] && touchesPage(p, p % w)) grow(p);
  while (sp) {
    const p = stack[--sp], x = p % w;
    if (x > 0) grow(p - 1);
    if (x < w - 1) grow(p + 1);
    if (p >= w) grow(p - w);
    if (p < n - w) grow(p + w);
  }
  // the patch's own soft edge (where it meets the figure's outline, and its faded rim): the pale grey one or two pixels next to it
  for (let pass = 0; pass < 2; pass++) {
    const add = [];
    for (let p = from; p < n; p++) {
      if (out[p] || !cand[p]) continue;
      const x = p % w;
      if ((x > 0 && out[p - 1]) || (x < w - 1 && out[p + 1]) || (p >= w && out[p - w]) || (p < n - w && out[p + w])) add.push(p);
    }
    for (const p of add) out[p] = 1;
  }
  return out;
}

/** Clears the white page around a drawing, in place, and the cast shadow joined to it (`shadow: false` leaves the shadow, for the tests that
 *  prove it takes nothing else). Returns how many pixels were cleared (0: the picture has no page at its edges). */
export function cutPage(img, { shadow: clearShadow = true } = {}) {
  const { data: d, width: w, height: h } = img;
  const n = w * h, page = new Uint8Array(n), stack = new Int32Array(n);
  let top = 0, cleared = 0;
  const seed = (p) => { if (!page[p] && isPage(d, p * 4)) { page[p] = 1; stack[top++] = p; } };
  for (let x = 0; x < w; x++) { seed(x); seed((h - 1) * w + x); }
  for (let y = 0; y < h; y++) { seed(y * w); seed(y * w + w - 1); }
  while (top) {
    const p = stack[--top], x = p % w;
    cleared++;
    if (x > 0) seed(p - 1);
    if (x < w - 1) seed(p + 1);
    if (p >= w) seed(p - w);
    if (p < n - w) seed(p + w);
  }
  if (!cleared) return 0;
  const shadow = clearShadow ? findShadow(d, w, h, page) : new Uint8Array(n);
  // the ring next to the cleared page: the outline's anti-aliased edge, a mix of the line colour and white. Unmix it (colour to
  // alpha): the alpha is how far the pixel is from white, and the colour is what it was before white was mixed in.
  const ring = [];
  for (let p = 0; p < n; p++) {
    if (page[p] || shadow[p]) continue;
    const x = p % w;
    if ((x > 0 && page[p - 1]) || (x < w - 1 && page[p + 1]) || (p >= w && page[p - w]) || (p < n - w && page[p + w])) ring.push(p);
  }
  for (const p of ring) {
    const i = p * 4, a = Math.max(255 - d[i], 255 - d[i + 1], 255 - d[i + 2]) / 255;
    if (a <= 0) { d[i + 3] = 0; continue; }
    for (let k = 0; k < 3; k++) d[i + k] = Math.round(Math.min(255, Math.max(0, (d[i + k] - 255 * (1 - a)) / a)));
    d[i + 3] = Math.round(255 * a);
  }
  for (let p = 0; p < n; p++) if (page[p] || shadow[p]) d[p * 4 + 3] = 0;
  return cleared;
}

/** The lowest row of a cut picture that has any of the figure in it (alpha above a faint haze), or -1 if none. A creature's picture is
 *  trimmed to it so the figure's feet sit at the bottom of its box, on its tile. */
export function opaqueBottom(img) {
  const { data: d, width: w, height: h } = img;
  for (let y = h - 1; y >= 0; y--) for (let x = 0; x < w; x++) if (d[(y * w + x) * 4 + 3] > 16) return y;
  return -1;
}

/** One byte per pixel, non-zero where the figure is (alpha above a faint haze): what the floor ellipse is fitted to. */
export function alphaMask(img) {
  const { data: d, width: w, height: h } = img, mask = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) mask[i] = d[i * 4 + 3] > 16 ? 1 : 0;
  return mask;
}

// ---- the stored cut-out (rule 801.2) -------------------------------------------------------------------------------------------------------
// What the Worker stores for each new drawing: the picture with its page off, trimmed to the figure and scaled down, and the floor ellipse
// the figure stands in. Every kind but a tile gets one the same way (a tile is the ground: it has no page and is never cut).
export const CUT_VERSION = 2;       // 2: the floor ellipse reaches every paw (floor-ellipse.js). Bump to cut every drawing again (the sweep and ensureCut treat an older row as not cut)
export const UNCUT_KINDS = ["tile"];
export const CUT_MAX = 512;         // the stored cut's longest side: the board shows a drawing at well under 384, a card at 360 device pixels
export const CUT_PAD = 0.02;        // transparent margin round the figure, as a fraction of its longest side
export const MIN_PAGE = 0.15;       // the page must be at least this much of the picture, and ...
export const MIN_RING = 0.8;        // ... this much of its border, or the picture is a scene or a coloured ground: nothing to cut
export const MIN_FIGURE = 0.04;     // a figure smaller than this is a white figure the page flood leaked into
export const EDGE_PX = 2;           // a figure within this many pixels of the frame is cut off by it

/** Scales RGBA to w x h by area averaging on premultiplied alpha (no dark or pale fringe where the edge fades). */
function scaleBox(src, sw, sh, w, h) {
  const out = new Uint8ClampedArray(w * h * 4), kx = sw / w, ky = sh / h;
  for (let y = 0; y < h; y++) {
    const y0 = y * ky, y1 = (y + 1) * ky;
    for (let x = 0; x < w; x++) {
      const x0 = x * kx, x1 = (x + 1) * kx;
      let r = 0, g = 0, b = 0, a = 0, wt = 0;
      for (let sy = Math.floor(y0); sy < Math.min(sh, Math.ceil(y1)); sy++) {
        const wy = Math.min(sy + 1, y1) - Math.max(sy, y0);
        for (let sx = Math.floor(x0); sx < Math.min(sw, Math.ceil(x1)); sx++) {
          const wgt = wy * (Math.min(sx + 1, x1) - Math.max(sx, x0)), i = (sy * sw + sx) * 4, al = src[i + 3] / 255 * wgt;
          r += src[i] * al; g += src[i + 1] * al; b += src[i + 2] * al; a += al; wt += wgt;
        }
      }
      const o = (y * w + x) * 4;
      if (a > 0) { out[o] = r / a; out[o + 1] = g / a; out[o + 2] = b / a; out[o + 3] = Math.round(255 * a / wt); }
    }
  }
  return out;
}

/**
 * Cuts one drawing for storage (in place on `img`, a decoded RGBA picture). `state`:
 * - tile: never cut (ground, not an asset); nothing else is returned;
 * - nopage: the picture has no white page round it (a scene, a coloured ground): nothing to cut, nothing stored;
 * - thin: the figure is mostly white and the page leaked into it: nothing stored;
 * - edge: the figure touches the frame (its feet or a side are cut off): the cut is stored, the drawing is still better than a white square;
 * - done: a clean cut.
 * With a state that stores, `cut` is the trimmed picture {data, width, height} and `stance` its floor ellipse {w, h, cx, cy, rx, top, front}
 * in the cut's own pixels, the shape the board places a drawing by. `cleared` and `figure` are fractions of the original picture.
 */
export function cutDrawing(img, kind) {
  if (UNCUT_KINDS.includes(kind)) return { state: "tile" };
  const { data: d, width: w, height: h } = img, n = w * h;
  const cleared = cutPage(img) / n;
  let border = 0;
  for (let x = 0; x < w; x++) border += (d[x * 4 + 3] === 0) + (d[((h - 1) * w + x) * 4 + 3] === 0);
  for (let y = 1; y < h - 1; y++) border += (d[y * w * 4 + 3] === 0) + (d[(y * w + w - 1) * 4 + 3] === 0);
  const ring = border / (2 * (w + h) - 4);
  let x0 = w, x1 = -1, y0 = h, y1 = -1, opaque = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (d[(y * w + x) * 4 + 3] > 16) { opaque++; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  const figure = opaque / n, fractions = { cleared: Math.round(cleared * 1e4) / 1e4, figure: Math.round(figure * 1e4) / 1e4 };
  if (cleared < MIN_PAGE || ring < MIN_RING) return { state: "nopage", ...fractions };
  if (figure < MIN_FIGURE) return { state: "thin", ...fractions };
  const edge = x0 < EDGE_PX || y0 < EDGE_PX || x1 > w - 1 - EDGE_PX || y1 > h - 1 - EDGE_PX;
  const bw = x1 - x0 + 1, bh = y1 - y0 + 1, pad = Math.ceil(CUT_PAD * Math.max(bw, bh)), cw = bw + 2 * pad, ch = bh + 2 * pad;
  const trimmed = new Uint8ClampedArray(cw * ch * 4);
  for (let y = 0; y < bh; y++) trimmed.set(d.subarray(((y0 + y) * w + x0) * 4, ((y0 + y) * w + x0 + bw) * 4), ((y + pad) * cw + pad) * 4);
  const k = Math.min(1, CUT_MAX / Math.max(cw, ch)), ow = Math.max(1, Math.round(cw * k)), oh = Math.max(1, Math.round(ch * k));
  const out = k < 1 ? scaleBox(trimmed, cw, ch, ow, oh) : trimmed;
  const cut = { data: out, width: ow, height: oh };
  const fl = floorEllipse(alphaMask(cut), ow, oh);
  const r2 = (v) => Math.round(v * 100) / 100;
  const stance = fl ? { w: ow, h: oh, cx: r2(fl.cx), cy: r2(fl.cy), rx: r2(fl.rx), top: r2(fl.top), front: r2(fl.front) } : null;
  return { state: edge ? "edge" : "done", cut, stance, ...fractions };
}
