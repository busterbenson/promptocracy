// A creature drawing's white page comes off before the board shows it (public/js/cutout.js). Plain node, no Worker.
// Run: npm test.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join as pjoin } from "node:path";
import { alphaMask, CUT_MAX, CUT_PAD, cutDrawing, cutPage, opaqueBottom } from "../public/js/cutout.js";
import { floorEllipse } from "../public/js/floor-ellipse.js";
import { encode as encodePng } from "fast-png";
import { cutBytes, decodeImage } from "../src/lib/art-cut.js";
import { ROOT } from "./lib.mjs";

let pass = 0, fail = 0;
const check = (name, ok, detail = "") => {
  if (ok) { pass++; console.log(`  ok    ${name}`); }
  else { fail++; console.log(`  FAIL  ${name}${detail ? "  -> " + detail : ""}`); }
};

// A 24x24 drawing the way the model makes one: a navy figure (8..15) with a white eye inside it (11..12), a one-pixel soft edge
// round the figure (half navy, half white), on a white page with JPEG-ish noise (245..255, a touch off grey).
const W = 24, NAVY = [31, 42, 68];
function drawing({ page = (x, y) => { const v = 245 + ((x * 7 + y * 13) % 11); return [v, v - ((x + y) % 3), v]; } } = {}) {
  const data = new Uint8ClampedArray(W * W * 4);
  for (let y = 0; y < W; y++) for (let x = 0; x < W; x++) {
    const i = (y * W + x) * 4, inFig = x >= 8 && x <= 15 && y >= 8 && y <= 15, edge = x >= 7 && x <= 16 && y >= 7 && y <= 16 && !inFig, eye = x >= 11 && x <= 12 && y >= 11 && y <= 12;
    const c = eye ? [255, 255, 255] : inFig ? NAVY : edge ? NAVY.map((v) => Math.round((v + 255) / 2)) : page(x, y);
    data.set([...c, 255], i);
  }
  return { data, width: W, height: W };
}
const px = (img, x, y) => [...img.data.subarray((y * W + x) * 4, (y * W + x) * 4 + 4)];

console.log("the page comes off");
{
  const img = drawing(), n = cutPage(img);
  check("every page pixel is cleared (24x24 less the 10x10 figure with its edge)", n === W * W - 100, String(n));
  check("the corners and the page next to the figure are transparent", [[0, 0], [23, 23], [0, 23], [6, 12], [17, 12]].every(([x, y]) => px(img, x, y)[3] === 0));
  check("the figure is untouched and opaque", JSON.stringify(px(img, 9, 9)) === JSON.stringify([...NAVY, 255]));
  check("the white eye INSIDE the figure stays white and opaque (only page reached from the edges goes)", JSON.stringify(px(img, 11, 11)) === "[255,255,255,255]");
  const e = px(img, 7, 12);
  // colour to alpha takes the most see-through colour that mixes back to the pixel, so the edge comes back a darker navy than the
  // line (the line's own colour can't be known from one mixed pixel); what matters is that no pale fringe is left
  check("the soft edge is unmixed from white: partly see-through and dark (navy-ish), not a pale fringe", e[3] > 100 && e[3] < 140 && e[0] < 60 && e[1] < 60 && e[2] < 90 && e[2] > e[0], String(e));
}
console.log("what is not a page stays");
{
  const full = drawing({ page: (x, y) => [40, 120 + x, 200 - y] });   // full bleed, like the tests' stub drawings
  const before = full.data.slice(), n = cutPage(full);
  check("a picture with no white at its edges is left exactly as it was (returns 0)", n === 0 && full.data.every((v, i) => v === before[i]));
  const pale = drawing({ page: () => [250, 236, 190] });   // a pale yellow ground is a colour, not the page
  check("a pale coloured ground is not taken for the page", cutPage(pale) === 0);
}

console.log("a creature's picture is trimmed to its feet");
{
  const img = drawing(); cutPage(img);
  // the figure's soft edge runs to row 16 (partly see-through, still the figure); rows 17..23 are cleared page
  check("the lowest row with any figure in it is the soft edge's bottom (16), not the page's (23)", opaqueBottom(img) === 16, String(opaqueBottom(img)));
  const blank = { data: new Uint8ClampedArray(W * W * 4), width: W, height: W };
  check("a picture with nothing left in it says so (-1)", opaqueBottom(blank) === -1);
  const full = drawing({ page: (x, y) => [40, 120 + x, 200 - y] });
  check("an uncut full-bleed picture reaches its last row (nothing to trim)", opaqueBottom(full) === W - 1);
}

// ---- the stored cut-out (rule 801.2): the real saved drawings of Rickshaw as fixtures, then a negative control for every way a cut fails ----------
// tests/fixtures/drawings holds the exact bytes the game's catalog.json names (the file names say which entry; the first 8 hex digits are the
// start of the hash the catalog uses, which the first check recomputes), so what passes here is what the Worker sees in production.
const FIX = pjoin(ROOT, "tests/fixtures/drawings");
const fix = (f) => readFileSync(pjoin(FIX, f));
const REAL = { "C2-thermostat-of-doom.jpg": ["2c077249", "creature"], "C3-unread-inbox.jpg": ["a78d09af", "creature"], "C8-doomscroll.jpg": ["a1d93c7c", "creature"], "C11-helpful-robot.jpg": ["e8bb6813", "creature"], "C12-pancake.jpg": ["34c04596", "creature"], "S1-house.jpg": ["a30fd5f3", "structure"], "I1-flower.jpg": ["e0257861", "item"] };
const sha = (b) => createHash("sha256").update(b).digest("hex");
const alphaOf = (r, x, y) => { const i = decodeImage(r.png); return i.data[(y * i.width + x) * 4 + 3]; };

console.log("real drawings: every kind but a tile is cut the same way");
{
  check("the fixtures are the catalog's own bytes: each one's SHA-256 starts with the hash catalog.json names", Object.entries(REAL).every(([f, [h]]) => sha(fix(f)).startsWith(h)));
  for (const [f, [, kind]] of Object.entries(REAL)) {
    const r = cutBytes(fix(f), kind), st = r.stance, im = r.png && decodeImage(r.png);
    check(`${f} (${kind}): a clean cut, trimmed and scaled to at most ${CUT_MAX} px, its stance inside the picture`, r.state === "done" && im && Math.max(im.width, im.height) <= CUT_MAX && im.width === st.w && im.height === st.h && st.rx > 0 && st.cx - st.rx >= 0 && st.cx + st.rx <= st.w && st.front <= st.h && st.top >= 0 && st.cy < st.front, JSON.stringify([r.state, st]));
    check(`${f}: the corners are transparent and the picture is mostly figure (trimmed to its box)`, [[0, 0], [st.w - 1, 0], [0, st.h - 1], [st.w - 1, st.h - 1]].every(([x, y]) => alphaOf(r, x, y) === 0) && r.figure > 0.05);
  }
  const a = cutBytes(fix("C12-pancake.jpg"), "creature"), b = cutBytes(fix("C12-pancake.jpg"), "creature");
  check("the same bytes in give the same cut out, byte for byte (the cut is reproducible; a browser's canvas is not)", sha(a.png) === sha(b.png) && JSON.stringify(a.stance) === JSON.stringify(b.stance));
  check("a tile is never cut: no picture, no stance (Grass has no page either way)", JSON.stringify(cutBytes(fix("T1-grass.jpg"), "tile")) === '{"state":"tile"}');
  const grass = cutBytes(fix("T1-grass.jpg"), "creature");
  check("and a full-bleed picture of the ground, asked as a creature, has no page: nopage, nothing stored", grass.state === "nopage" && !grass.png);
  const img = decodeImage(fix("C12-pancake.jpg")), r0 = cutDrawing(img, "creature"), full = decodeImage(fix("C12-pancake.jpg"));
  cutPage(full);
  const f = floorEllipse(alphaMask(full), full.width, full.height), k = (Math.max(...[0].map(() => 1)), 1);
  check("the stored stance is the full-size picture's floor ellipse, scaled: its width is within 2% of the one fitted on the uncut-size pixels", (() => {
    let x0 = full.width, x1 = -1, y0 = full.height, y1 = -1;
    for (let y = 0; y < full.height; y++) for (let x = 0; x < full.width; x++) if (full.data[(y * full.width + x) * 4 + 3] > 16) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
    const bw = x1 - x0 + 1, bh = y1 - y0 + 1, pad = Math.ceil(CUT_PAD * Math.max(bw, bh)), scale = (Math.max(bw, bh) + 2 * pad) / Math.max(r0.stance.w, r0.stance.h);
    return Math.abs(r0.stance.rx * scale - f.rx) <= 0.02 * f.rx + 1 && Math.abs((r0.stance.cx * scale + x0 - pad) - f.cx) <= 0.02 * f.rx + 1;
  })(), JSON.stringify([r0.stance, f]));
}

console.log("the cast shadow (Unread Inbox, Doomscroll) goes; grey metal and a coloured puddle stay");
{
  const opaque = (img) => { let n = 0; for (let i = 3; i < img.data.length; i += 4) if (img.data[i] > 16) n++; return n; };
  const pair = (f) => { const on = decodeImage(fix(f)), off = decodeImage(fix(f)); cutPage(on); cutPage(off, { shadow: false }); return { on, off, eOn: floorEllipse(alphaMask(on), on.width, on.height), eOff: floorEllipse(alphaMask(off), off.width, off.height) }; };
  const inbox = pair("C3-unread-inbox.jpg"), scroll = pair("C8-doomscroll.jpg");
  check("Unread Inbox: the shadow under it and the bear's is cleared (about 12% of its opaque pixels), and its floor ellipse is narrower (rx 404 to 384) and moves right (cx 523 to 543) onto the figures", opaque(inbox.on) < opaque(inbox.off) * 0.9 && inbox.eOn.rx < inbox.eOff.rx - 15 && inbox.eOn.cx > inbox.eOff.cx + 10, JSON.stringify([opaque(inbox.on), opaque(inbox.off), inbox.eOn, inbox.eOff]));
  check("Doomscroll: its shadow is cleared (6% of the opaque pixels) and the ellipse narrows (rx 164 to 147) and rises off the shadow's tip (front 831 to 822)", opaque(scroll.on) < opaque(scroll.off) * 0.95 && scroll.eOn.rx < scroll.eOff.rx - 10 && scroll.eOn.front < scroll.eOff.front - 5, JSON.stringify([opaque(scroll.on), opaque(scroll.off), scroll.eOn, scroll.eOff]));
  const same = (a, b) => a.data.length === b.data.length && a.data.every((v, i) => v === b.data[i]);
  for (const f of ["C11-helpful-robot.jpg", "C2-thermostat-of-doom.jpg", "C12-pancake.jpg", "S1-house.jpg", "I1-flower.jpg"]) {
    const p = pair(f);
    check(`${f}: the shadow rule changes NOT ONE pixel (the Helpful Robot's grey metal, the Thermostat's blue melt puddle, and every soft outline edge stay as they were)`, same(p.on, p.off));
  }
  // negative controls on drawn pictures: what the shadow rule must leave alone. A 40x40 page, a figure (dark navy outline, 2 px) at 10..29, with a
  // flat patch of `patch` on the page below-right of it, touching its outline, in rows 24..33.
  const scene = ({ patch, rows = [24, 33], figFill = [200, 200, 200] }) => {
    const W2 = 40, data = new Uint8ClampedArray(W2 * W2 * 4);
    for (let y = 0; y < W2; y++) for (let x = 0; x < W2; x++) {
      const outline = x >= 10 && x <= 29 && y >= 4 && y <= 29 && (x < 12 || x > 27 || y < 6 || y > 27), body = x >= 10 && x <= 29 && y >= 4 && y <= 29;
      const c = outline ? NAVY : body ? figFill : patch && x >= 30 && x <= 37 && y >= rows[0] && y <= rows[1] ? patch : [255, 255, 255];
      data.set([...c, 255], (y * W2 + x) * 4);
    }
    return { data, width: W2, height: W2 };
  };
  const cleared = (img) => { let n = 0; for (let i = 3; i < img.data.length; i += 4) n += img.data[i] === 0; return n; };
  const PATCH = 8 * 10, baseline = scene({ patch: null }); cutPage(baseline);
  const grey = scene({ patch: [205, 205, 205] }); cutPage(grey);
  check("control (the shadow rule does fire): a flat pale grey patch on the page at the figure's foot is cleared along with the page (the same pixels count as cleared as with white there)", cleared(grey) === cleared(baseline), `${cleared(grey)} vs ${cleared(baseline)}`);
  const blue = scene({ patch: [190, 215, 235] }); cutPage(blue);
  check("a coloured patch (a blue puddle) is the figure's, not a shadow: it stays", cleared(blue) === cleared(baseline) - PATCH);
  const dark = scene({ patch: [110, 110, 110] }); cutPage(dark);
  check("a dark grey patch (metal, a dark base) is darker than any cast shadow: it stays", cleared(dark) === cleared(baseline) - PATCH);
  const high = scene({ patch: [205, 205, 205], rows: [4, 8] }); cutPage(high);
  check("a pale grey patch in the upper part of the figure is not on the floor: it stays", cleared(high) === cleared(baseline) - 8 * 5);
  const enclosed = scene({ patch: null, figFill: [205, 205, 205] }); cutPage(enclosed);
  check("pale grey metal INSIDE an outlined figure is not joined to the page: it stays", cleared(enclosed) === cleared(baseline));
  const off = scene({ patch: [205, 205, 205] }); cutPage(off, { shadow: false });
  check("the shadow rule can be turned off (the tests' control): the same grey patch stays then", cleared(off) === cleared(baseline) - PATCH);
}

console.log("every way a cut fails records its state (negative controls), and each has a positive twin");
{
  const W2 = 100;
  const make = (paint) => { const data = new Uint8ClampedArray(W2 * W2 * 4); for (let y = 0; y < W2; y++) for (let x = 0; x < W2; x++) data.set([...paint(x, y), 255], (y * W2 + x) * 4); return { data, width: W2, height: W2 }; };
  const WHITE = [255, 255, 255], RED = [190, 60, 50];
  const box = (x0, y0, x1, y1) => (x, y) => (x >= x0 && x <= x1 && y >= y0 && y <= y1 ? RED : WHITE);
  const ring = (gap) => (x, y) => { const d = Math.hypot(x - 50, y - 50); return d >= 32.5 && d <= 33.5 && !(gap && x === 50 && y < 50) ? NAVY : WHITE; };   // a white ghost: a thin navy outline round a white inside
  const ok = cutDrawing(make(box(30, 20, 69, 79)), "creature");
  check("a figure well inside a white page is done, with a stance", ok.state === "done" && ok.stance && ok.cut.width === ok.stance.w);
  check("nopage: a full-bleed scene (no white at its edges) is left alone and nothing is stored", cutDrawing(make((x, y) => [40, 120 + (x >> 2), 200 - (y >> 2)]), "creature").state === "nopage");
  check("nopage: a pale coloured ground is a colour, not the page", cutDrawing(make(() => [250, 236, 190]), "creature").state === "nopage");
  check("nopage: a picture that is page on one side only (the figure's ground fills the rest) is not a figure on a page", cutDrawing(make((x, y) => (x < 20 ? WHITE : RED)), "creature").state === "nopage");
  const bottom = cutDrawing(make(box(30, 20, 69, 99)), "creature"), side = cutDrawing(make(box(0, 20, 60, 79)), "creature"), top = cutDrawing(make(box(30, 0, 69, 79)), "creature");
  check("edge: a figure cut off by the bottom, the side or the top of the frame is stored but says so", bottom.state === "edge" && side.state === "edge" && top.state === "edge" && bottom.cut && bottom.stance);
  check("edge control: the same figure one pixel further from the frame (3 px) is done", cutDrawing(make(box(30, 20, 69, 96)), "creature").state === "done");
  const closed = cutDrawing(make(ring(false)), "creature"), leaky = cutDrawing(make(ring(true)), "creature");
  check("thin: a white figure whose outline has a one-pixel gap lets the page in: only its thin outline is left, nothing is stored", leaky.state === "thin" && !leaky.cut, `${leaky.state} ${leaky.figure}`);
  check("thin control: the same ghost with a closed outline keeps its white inside and is done", closed.state === "done" && closed.figure > 0.2, `${closed.state} ${closed.figure}`);
  check("a tile is never cut", cutDrawing(make(box(30, 20, 69, 79)), "tile").state === "tile");
  const junk = cutBytes(new TextEncoder().encode("this is not a picture at all"), "creature"), webp = cutBytes(new Uint8Array([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50, 1, 2, 3, 4]), "creature"), cut = cutBytes(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]), "creature");
  check("unsupported: text, a WebP and a truncated JPEG are not cut and do not throw", junk.state === "unsupported" && webp.state === "unsupported" && cut.state === "unsupported");
  // PNG forms other than the 8-bit RGB/RGBA the models make: 16-bit RGBA and grey+alpha decode to the same pixels; an indexed one is unsupported, never a throw
  const rgba8 = new Uint8Array(W2 * W2 * 4), rgba16 = new Uint16Array(W2 * W2 * 4), grey = new Uint8Array(W2 * W2 * 2);
  for (let y = 0; y < W2; y++) for (let x = 0; x < W2; x++) { const i = y * W2 + x, v = x >= 30 && x < 70 && y >= 20 && y < 80 ? 90 : 255; rgba8.set([v, v, v, 255], i * 4); rgba16.set([v * 257, v * 257, v * 257, 65535], i * 4); grey.set([v, 255], i * 2); }
  const png8 = cutBytes(encodePng({ width: W2, height: W2, data: rgba8, channels: 4, depth: 8 }), "creature"), png16 = cutBytes(encodePng({ width: W2, height: W2, data: rgba16, channels: 4, depth: 16 }), "creature"), pngG = cutBytes(encodePng({ width: W2, height: W2, data: grey, channels: 2, depth: 8 }), "creature");
  check("an 8-bit RGBA PNG, a 16-bit one and grey+alpha all cut the same figure (done, same stance)", png8.state === "done" && png16.state === "done" && pngG.state === "done" && JSON.stringify(png8.stance) === JSON.stringify(png16.stance) && JSON.stringify(png8.stance) === JSON.stringify(pngG.stance));
  check("a picture over the pixel cap is not decoded: unsupported, no throw", cutBytes(encodePng({ width: 2100, height: 2100, data: new Uint8Array(2100 * 2100 * 4), channels: 4, depth: 8 }), "creature").state === "unsupported");
  const big = cutDrawing(make(box(10, 10, 89, 89)), "structure");
  check("a picture already under the size cap is not scaled up", big.cut.width <= W2);
}

console.log("the floor ellipse reaches every paw of a side-on four-legged figure (Charlie, C14), and moves nothing that stands on two feet");
{
  const cut = (f) => { const img = decodeImage(fix(f)); return { img, mask: alphaMask(img) }; };
  const ch = cut("C14-charlie-cut.png"), W = ch.img.width, H = ch.img.height;
  const near = floorEllipse(ch.mask, W, H, undefined, false), all = floorEllipse(ch.mask, W, H);
  check("the version 1 fit covers his front paws only (x 206 to 380 of a 425 wide figure whose back paws stand at x 25 to 70)", near.left > 150 && near.right > 370, JSON.stringify(near));
  check("the fit now spans back paws to front paws (left within 40 px of the back paw, right on the front one)", all.left <= 40 && all.right >= 370, JSON.stringify(all));
  check("...its front stays on the near paw, its centre moves to the middle of the paws, and it is 0.669 as deep as wide", all.front === near.front && Math.abs(all.cx - 199) <= 6 && Math.abs(all.ry / all.rx - 0.669) < 0.01, JSON.stringify(all));
  check("the tail and the head do not stretch it: its top edge stays below the shoulder line", all.cy - all.ry > 250, JSON.stringify(all));
  const knee = cut("C-creaking-knee-cut.png"), k0 = floorEllipse(knee.mask, knee.img.width, knee.img.height, undefined, false), k1 = floorEllipse(knee.mask, knee.img.width, knee.img.height);
  check("the Creaking Knee (a cane and four stumps) was a cane's width; it now spans its feet", k0.rx < 70 && k1.rx > 130, JSON.stringify([k0.rx, k1.rx]));
  // Upright and compact figures must not move: each fixture drawing is cut, then fitted with and without the reach.
  for (const f of ["C12-pancake.jpg", "C2-thermostat-of-doom.jpg", "C3-unread-inbox.jpg", "C8-doomscroll.jpg", "I1-flower.jpg", "S1-house.jpg"]) {
    const img = decodeImage(fix(f)); cutPage(img);
    const m = alphaMask(img), a = floorEllipse(m, img.width, img.height, undefined, false), b = floorEllipse(m, img.width, img.height);
    check(`${f}: the reach moves nothing (same floor ellipse)`, JSON.stringify(a) === JSON.stringify(b), JSON.stringify([a, b]));
  }
  // A two-footed figure with an arm hanging well off the floor: still the feet only.
  const w = 120, h = 200, m2 = new Uint8Array(w * h), rect = (x0, y0, x1, y1) => { for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) m2[y * w + x] = 1; };
  rect(40, 20, 80, 150); rect(42, 150, 54, 199); rect(66, 150, 78, 195); rect(15, 60, 40, 130);
  const u0 = floorEllipse(m2, w, h, undefined, false), u1 = floorEllipse(m2, w, h);
  check("a two-footed figure with an arm hanging well off the floor: the reach does not move the ellipse", JSON.stringify(u0) === JSON.stringify(u1), JSON.stringify([u0, u1]));
  // The Helpful Robot stands on two wheels, the back one drawn higher: its ellipse now spans both (it was the front wheel's width).
  const rb = decodeImage(fix("C11-helpful-robot.jpg")); cutPage(rb);
  const r0 = floorEllipse(alphaMask(rb), rb.width, rb.height, undefined, false), r1 = floorEllipse(alphaMask(rb), rb.width, rb.height);
  check("the Helpful Robot's ellipse grows from the front wheel to both wheels (left 502 -> 219; the same right edge and front)", r1.left < 250 && r1.right === r0.right && r1.front === r0.front, JSON.stringify([r0, r1]));
  // Charlie on a white page (as the model draws him), through the cutter that stores the stance.
  const P = 40, pw = W + 2 * P, ph = H + 2 * P, page = new Uint8ClampedArray(pw * ph * 4).fill(255);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const a = ch.img.data[(y * W + x) * 4 + 3] / 255, i = ((y + P) * pw + x + P) * 4, j = (y * W + x) * 4; for (let c = 0; c < 3; c++) page[i + c] = Math.round(ch.img.data[j + c] * a + 255 * (1 - a)); }
  const r = cutDrawing({ data: page, width: pw, height: ph }, "creature");
  check("the cutter stores the wide fit: Charlie's cut-out, put through cutDrawing, gets a stance spanning his paws", r.stance && r.stance.rx > 150, JSON.stringify(r.stance));
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
