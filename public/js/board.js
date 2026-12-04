// The board: an isometric view of blank square tiles on an endless sea, drawn as SVG from GET /<slug>/api/board.
// One fixed angle (azimuth 45, elevation ~42): x (east) runs up and to the right, y (north) up and to the left.
// A charted tile is a blank slab; the faint grid is the endless sea; a ring of dashed fog marks what is uncharted.
// Pieces are the players' traced shapes in their colors, their feet on the tile's centre with a contact shadow, mirrored
// toward the way they last moved. Coordinates are NOT drawn: a tile's name ("3N 2E") shows on hover (mouse), on
// right-click, and on long-press (touch). The interface board.html uses:
//   const b = await createBoard(container, { onSelect(x, y) })   // onSelect(null, null) = tapped the sea
//   b.setData(board, meKey)   redraw from an /api/board reply (meKey: the color key of the person looking)
//   b.select(x, y)            highlight a tile (null clears)
//   b.selectStructure(id, center)  outline a structure's footprint (null clears); center also moves the view onto it
// A piece or creature inside a building (public/js/inside.js) is not drawn; the building carries a small badge of colour dots, one per occupant the viewer can see.
// createBoard also takes onInside(structure): called when "You" is pressed and the viewer's own piece is inside a building.
//   b.setReach(tiles)         dashed highlight on the tiles you may move to ([{x, y}]); none clears
//   b.screenPos(x, y)         page coordinates of a tile's centre (tests use this to click it)
//   b.recenter(meKey)         back to the whole island, or onto the viewer's piece
// A "3D" button (only where WebGL2 exists; off until pressed; remembered per viewer) swaps the drawing for public/js/board3d.js, a second renderer of the SAME data: the
// selection, the reach and the view's target and zoom carry over, and a tap there calls the same onSelect. b.mode is "svg" or "webgl".
import { insideOf, occupantsOf } from "/js/inside.js";
import { drawOrder } from "/js/depth.js";
import { WORLD_PER_PX, groundOfView, viewOfGround } from "/js/board3d-scene.js";
import { HW, HH, DEPTH, ensureDefs, pieceSVG, creatureSVG, creatureArtSVG, structureArtSVG, structureArt, structureMarkerSVG, structureMarker, creatureZ, creatureArtTop, cutBoardArt } from "/js/pieces.js";

export const LONG_PRESS_MS = 500;
const f1 = (n) => n.toFixed(1);
const P = (wx, wy) => [(wx - wy) * HW, -(wx + wy) * HH];       // a point on the ground plane -> the drawing
const pts = (a) => a.map((p) => f1(p[0]) + "," + f1(p[1])).join(" ");
const dn = (p, d) => [p[0], p[1] + d];
const top = (x, y) => [P(x, y), P(x + 1, y), P(x + 1, y + 1), P(x, y + 1)];
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const K = (x, y) => x + "," + y;
const ring = (charted, r) => {
  const out = new Set();
  for (const k of charted) {
    const [x, y] = k.split(",").map(Number);
    for (let dx = -r; dx <= r; dx++) for (let dy = -r; dy <= r; dy++) if (!charted.has(K(x + dx, y + dy))) out.add(K(x + dx, y + dy));
  }
  return out;
};
const bbox = (keys) => {
  let a = 1e9, b = 1e9, c = -1e9, d = -1e9;
  for (const k of keys) { const [x, y] = k.split(",").map(Number); for (const p of top(x, y)) { a = Math.min(a, p[0]); b = Math.min(b, p[1]); c = Math.max(c, p[0]); d = Math.max(d, p[1] + DEPTH); } }
  return { x: a, y: b, w: c - a, h: d - b };
};

// A tile entry's drawing fills the tiles that are it: one pattern per distinct drawing, sized to each tile (rule 701.1).
// Only an address the Worker serves is ever drawn.
const ART = /^\/[A-Za-z0-9_-]+\/art\/[0-9a-f]{64}$/;
const artList = (tiles) => [...new Set(tiles.map((t) => t.art).filter((a) => typeof a === "string" && ART.test(a)))];
const artPatterns = (arts, id) => arts.map((a, i) => `<pattern id="${id}-a${i}" width="1" height="1" viewBox="0 0 1 1" preserveAspectRatio="xMidYMid slice"><image href="${esc(a)}" width="1" height="1" preserveAspectRatio="xMidYMid slice"/></pattern>`).join("");

// The whole scene as markup. `sel` is the selected tile; `me` the color key of the viewer. Used by the board and the landing page.
export function sceneSVG(board, { sel = null, me = null, id = "b", showFog = true, reach = [], grid = true } = {}) {
  const tiles = board.tiles.filter((t) => t.z === 0), structures = (board.structures || []).filter((o) => o.at.z === 0), arts = artList(tiles);
  const charted = new Set(tiles.map((t) => K(t.x, t.y)));
  const fog = showFog ? ring(charted, 2) : new Set(), fog1 = showFog ? ring(charted, 1) : new Set();
  let s = `<defs><radialGradient id="${id}-g" cx="50%" cy="50%" r="50%"><stop offset=".35" stop-color="#fff"/><stop offset="1" stop-color="#000"/></radialGradient>
<mask id="${id}-m" maskUnits="userSpaceOnUse" x="-900" y="-700" width="1800" height="1400"><rect x="-900" y="-700" width="1800" height="1400" fill="url(#${id}-g)"/></mask>
<pattern id="${id}-h" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(30)"><rect width="6" height="6" style="fill:var(--fog)"/><line x1="0" y1="0" x2="0" y2="6" style="stroke:var(--line);stroke-width:1.3"/></pattern>${artPatterns(arts, id)}</defs>`;
  let g = "";
  const R = 18;
  for (let k = -R; k <= R; k++) {
    const a = dn(P(k, -R), DEPTH), b = dn(P(k, R), DEPTH), c = dn(P(-R, k), DEPTH), e = dn(P(R, k), DEPTH);
    g += `M${f1(a[0])} ${f1(a[1])}L${f1(b[0])} ${f1(b[1])}M${f1(c[0])} ${f1(c[1])}L${f1(e[0])} ${f1(e[1])}`;
  }
  if (grid) s += `<path class="sea-grid" d="${g}" mask="url(#${id}-m)"/>`;   // the endless sea's faint grid (not in a card's picture of one square)
  for (const k of fog) {
    const [x, y] = k.split(",").map(Number);
    s += `<polygon class="fog" points="${pts(top(x, y).map((p) => dn(p, DEPTH)))}" style="fill:url(#${id}-h);opacity:${fog1.has(k) ? 1 : .45}"/>`;
  }
  for (const k of charted) {
    const [x, y] = k.split(",").map(Number), c = P(x + .5, y + .5);
    s += `<polygon class="foam" points="${pts(top(x, y).map((p) => [c[0] + (p[0] - c[0]) * 1.32, c[1] + (p[1] - c[1]) * 1.32 + DEPTH]))}"/>`;
  }
  // land, back to front
  for (const t of [...tiles].sort((a, b) => (b.x + b.y) - (a.x + a.y))) {
    const { x, y } = t, q = top(x, y);
    if (!charted.has(K(x - 1, y))) { const f = [q[3], q[0], dn(q[0], DEPTH), dn(q[3], DEPTH)]; s += `<polygon class="face" points="${pts(f)}"/><polygon class="s1" points="${pts(f)}"/>`; }
    if (!charted.has(K(x, y - 1))) { const f = [q[0], q[1], dn(q[1], DEPTH), dn(q[0], DEPTH)]; s += `<polygon class="face" points="${pts(f)}"/><polygon class="s2" points="${pts(f)}"/>`; }
    const ai = t.art ? arts.indexOf(t.art) : -1;
    s += `<polygon class="top" data-x="${x}" data-y="${y}" points="${pts(q)}"${ai >= 0 ? ` style="fill:url(#${id}-a${ai})"` : ""}/>`;
  }
  // Structures (rule 701.5): the footprint, w by h tiles, on the land; the drawing stands up on it with the pieces, below. A tap goes through to the tile under it.
  for (const o of structures) {
    const q = [P(o.at.x, o.at.y), P(o.at.x + o.w, o.at.y), P(o.at.x + o.w, o.at.y + o.h), P(o.at.x, o.at.y + o.h)];
    s += `<polygon class="structure${o.art ? "" : " plain"}" data-structure="${o.id}" points="${pts(q)}"/>`;
  }
  if (fog.size) {
    const list = [...fog].map((k) => k.split(",").map(Number));
    const far = (fx, fy) => list.reduce((m, p) => (fx * p[0] + fy * p[1] > fx * m[0] + fy * m[1] ? p : m), list[0]);
    for (const [fx, fy] of [[1, 1], [-1, -1]]) { const p = far(fx, fy), c = dn(P(p[0] + .5, p[1] + .5), DEPTH + 4); s += `<text class="uncharted" x="${f1(c[0])}" y="${f1(c[1])}" text-anchor="middle">UNCHARTED</text>`; }
  }
  const inset = (x, y, k) => { const c = P(x + .5, y + .5); return pts(top(x, y).map((v) => [c[0] + (v[0] - c[0]) * k, c[1] + (v[1] - c[1]) * k])); };
  const pieces = board.pieces.filter((p) => p.at.z === 0 && !insideOf(p, structures)).sort((a, b) => (b.at.x + b.at.y) - (a.at.x + a.at.y));
  for (const p of pieces) s += `<polygon class="rim" points="${inset(p.at.x, p.at.y, .86)}" style="stroke:${esc(p.color.hex)}"/>`;
  for (const t of reach) s += `<polygon class="reach" points="${inset(t.x, t.y, .86)}"/>`;
  const selO = sel && sel.structure != null ? structures.find((o) => o.id === sel.structure) : null;
  if (selO) s += `<polygon class="selected" points="${pts([P(selO.at.x, selO.at.y), P(selO.at.x + selO.w, selO.at.y), P(selO.at.x + selO.w, selO.at.y + selO.h), P(selO.at.x, selO.at.y + selO.h)])}"/>`;
  else if (sel && sel.x != null) s += `<polygon class="selected" points="${inset(sel.x, sel.y, .94)}"/>`;
  s += `<polygon class="hover" id="${id}-hov" points=""/>`;
  // Pieces and creatures (rule 602) together, back to front, so the nearer one draws on top. A creature is its own piece
  // (the Blob), or else a ring and the entry's kind letter; a resting one carries a z. Every shadow first, then every
  // figure: a shadow never paints over a piece, its own or a neighbour's.
  // A structure's drawing stands among them, its front corner on its front tile: what is in front of it draws over it, what is
  // behind it is hidden by it, and a piece standing on one of its tiles draws in front of it, so it is never lost inside.
  const creatures = (board.creatures || []).filter((c) => c.at.z === 0 && !insideOf(c, structures));
  const drawn = structures;   // every structure stands: its drawing, or a neutral marker when it has none
  const onStructure = (at) => drawn.find((o) => at.x >= o.at.x && at.x < o.at.x + o.w && at.y >= o.at.y && at.y < o.at.y + o.h);
  // Back to front by footprint (public/js/depth.js): one x + y per thing can't order a 1x1 piece against a 4x4 House. An occupant draws just in front of its structure,
  // and the occupants keep their own back-to-front order among themselves.
  const depth = ({ p, c, o }) => { if (o) return o.at.x + o.at.y; const at = (p || c).at, on = onStructure(at), d = at.x + at.y; return on ? on.at.x + on.at.y - .5 + (d - on.at.x - on.at.y) / 64 : d; };
  const foot = (item, w, h, at, on) => ({ item, x0: at.x, y0: at.y, x1: at.x + w, y1: at.y + h, d: depth(item), on });
  const things = [...drawn.map((o) => foot({ o }, o.w, o.h, o.at))];
  // only a structure is stood on: off a structure there is no dependency (a piece's item.o is undefined too, so matching on undefined tied pieces together)
  const standOn = (at) => { const o = onStructure(at); return o ? things.find((t) => t.item.o === o) : undefined; };
  for (const p of pieces) things.push(foot({ p }, 1, 1, p.at, standOn(p.at)));
  for (const c of creatures) things.push(foot({ c }, 1, 1, c.at, standOn(c.at)));
  const standing = drawOrder(things).map((t) => t.item);
  for (const { p, c } of standing) {
    if (!p && !c) continue;
    const at = P((p || c).at.x + .5, (p || c).at.y + .5);
    const art = p ? pieceSVG({ shape: p.shape, color: p.color, mirrored: !!p.mirrored, state: p.state, part: "shadow" }) : creatureArtSVG(c, { part: "shadow" }) || creatureSVG(c, { part: "shadow" });
    if (art) s += `<g class="${p ? "piece-shadow" : "creature-shadow"}" transform="translate(${f1(at[0])},${f1(at[1])})">${art}</g>`;
  }
  for (const { p, c, o } of standing) {
    if (o) {
      const at = P(o.at.x, o.at.y);
      s += `<g class="structure-art" data-structure="${o.id}" transform="translate(${f1(at[0])},${f1(at[1])})">${structureArtSVG(o) || structureMarkerSVG(o)}</g>`;
    } else if (p) {
      const at = P(p.at.x + .5, p.at.y + .5);
      s += `<g class="piece" data-piece="${esc(p.color.key)}" transform="translate(${f1(at[0])},${f1(at[1])})">${pieceSVG({ shape: p.shape, color: p.color, mirrored: !!p.mirrored, state: p.state, part: "art" })}</g>`;
    } else {
      const at = P(c.at.x + .5, c.at.y + .5);
      const art = creatureArtSVG(c, { part: "art" }) || creatureSVG(c, { part: "art" }) || `<circle cy="-13" r="11" class="cring"/><text y="-8.5" text-anchor="middle" class="cletter">${esc(String(c.entry || c.kind || "C").charAt(0))}</text>`;
      s += `<g class="creature" data-creature="${c.id}" transform="translate(${f1(at[0])},${f1(at[1])})">${art}${c.resting ? (({ x, y }) => `<text x="${f1(x)}" y="${f1(y)}" class="czz">z</text>`)(creatureZ(c)) : ""}</g>`;
    }
  }
  // A building with someone inside carries a small badge at its door (its front corner): one colour dot each, no text. Who is in it is on its card.
  for (const o of structures) {
    const who = occupantsOf(o, board, { me }).slice(0, 5);
    if (!who.length) continue;
    const c = P(o.at.x, o.at.y), w = who.length * 8 + 4;
    s += `<g class="inside-badge" data-structure="${o.id}" transform="translate(${f1(c[0])},${f1(c[1] - 7)})"><rect x="${f1(-w / 2)}" y="-6" width="${w}" height="12" rx="6"/>${who.map((q, i) => `<circle cx="${f1(-w / 2 + 6 + i * 8)}" cy="0" r="3" style="${q.kind === "player" ? `fill:${esc(q.piece.color.hex)}` : ""}"${q.kind === "creature" ? ' class="cdot"' : ""}/>`).join("")}</g>`;
  }
  // the fitted view takes in every standing structure's picture, which can rise above the land's own bounds
  const box = bbox(new Set([...charted, ...ring(charted, 1)]));
  for (const o of drawn) {
    const a = structureArt(o), f = P(o.at.x, o.at.y), top = f[1] + (a ? a.y : structureMarker(o).top);
    if (top < box.y) { box.h += box.y - top; box.y = top; }
  }
  // and every creature's cut picture: a huge one (a size class) stands taller than the ring of land above it
  for (const c of creatures) {
    const d = creatureArtTop(c), top = d === null ? null : P(c.at.x + .5, c.at.y + .5)[1] + d;
    if (top !== null && top < box.y) { box.h += box.y - top; box.y = top; }
  }
  return { markup: s, box, tiles };
}

// The 3D view needs WebGL2 (three.js r187 has no WebGL1). Asked once; the context made to ask is let go at once.
let GL2 = null;
export function webgl2Available() {
  if (GL2 === null) {
    try {
      const cv = document.createElement("canvas"), gl = cv.getContext("webgl2");
      GL2 = !!gl;
      if (gl && gl.getExtension("WEBGL_lose_context")) gl.getExtension("WEBGL_lose_context").loseContext();
    } catch { GL2 = false; }
  }
  return GL2;
}
const PREF_KEY = "promptocracy.board3d";   // "1" when this viewer left the 3D view on; per browser, never a rule (storage can be blocked: every access is guarded)
const readPref = () => { try { return localStorage.getItem(PREF_KEY) === "1"; } catch { return false; } };
const writePref = (on) => { try { localStorage.setItem(PREF_KEY, on ? "1" : "0"); } catch { /* blocked storage: the choice lasts until the page closes */ } };

/** The tip each tile shows (hover, right-click, long-press): whoever stands on it first, then its name, then the tile's own label. Map "x,y" -> text. Shared by both renderers. */
export function tileLabels(board, me) {
  const labels = new Map(board.tiles.filter((t) => t.z === 0).map((t) => [K(t.x, t.y), t.label]));
  // names show only on hover (mouse) or press-and-hold (touch): the tile's tip leads with whoever stands on it
  const named = new Map();
  const inside = (q) => insideOf(q, board.structures);
  for (const p of board.pieces) if (p.at.z === 0 && p.name && !inside(p)) { const k = K(p.at.x, p.at.y); named.set(k, [...(named.get(k) || []), me && p.color.key === me ? `${p.name} (you)` : p.name]); }
  for (const c of board.creatures || []) if (c.at.z === 0 && !inside(c)) { const k = K(c.at.x, c.at.y); named.set(k, [...(named.get(k) || []), `${c.name}${c.resting ? " (resting)" : ""}`]); }
  for (const o of board.structures || []) if (o.at.z === 0) for (let dx = 0; dx < o.w; dx++) for (let dy = 0; dy < o.h; dy++) { const k = K(o.at.x + dx, o.at.y + dy); named.set(k, [...(named.get(k) || []), o.name]); }   // a structure's name on each tile of it
  for (const t of board.tiles) if (t.z === 0 && t.name) { const k = K(t.x, t.y); named.set(k, [...(named.get(k) || []), t.name]); }   // a tile entry's name comes after whoever stands on it
  for (const [k, names] of named) labels.set(k, labels.get(k) ? `${names.join(", ")} · ${labels.get(k)}` : names.join(", "));
  return labels;
}

export async function createBoard(container, { onSelect, onInside } = {}) {
  ensureDefs();
  container.dataset.renderer = "svg";
  container.style.position = "relative";
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("role", "img");
  svg.setAttribute("aria-label", "The island: blank square tiles on an endless sea, with the players' pieces. The same tiles are listed below the board for keyboard and screen reader use.");
  container.appendChild(svg);
  const tip = Object.assign(document.createElement("div"), { className: "tip", hidden: true });
  const ctl = document.createElement("div");
  ctl.className = "board-ctl";
  ctl.innerHTML = '<button type="button" class="wide" data-ctl="me" aria-label="Center the board on your piece">You</button><button type="button" data-ctl="out" aria-label="Zoom out">−</button><button type="button" data-ctl="in" aria-label="Zoom in">+</button>' + (webgl2Available() ? '<button type="button" class="wide three-d" data-ctl="3d" aria-pressed="false" aria-label="3D view">3D</button>' : "");
  container.append(tip, ctl);

  let board = null, sel = null, me = null, labels = new Map(), reach = [];
  let r3 = null, want3 = false, token = 0, pinned3 = false;   // the 3D renderer when it is on (null while loading and when off), whether the viewer wants it, and a counter that cancels a load
  const btn3 = ctl.querySelector('[data-ctl="3d"]');
  const view = { cx: 0, cy: 0, w: 600 };
  let fitted = false, touched = false;   // touched: the person panned or zoomed, so the view is theirs
  const apply = () => {
    const r = container.clientHeight / Math.max(1, container.clientWidth), h = view.w * r;
    svg.setAttribute("viewBox", `${f1(view.cx - view.w / 2)} ${f1(view.cy - h / 2)} ${f1(view.w)} ${f1(h)}`);
  };
  let box = null;
  function fit() {
    if (!box) return;
    const w = container.clientWidth, h = container.clientHeight;
    view.cx = box.x + box.w / 2; view.cy = box.y + box.h / 2 - 10;
    view.w = Math.max(box.w * 1.02, box.h * 1.02 * w / Math.max(1, h));
    apply();
  }
  function centerOnMe(key) {
    touched = true;
    const p = board && board.pieces.find((q) => q.color.key === key);
    if (!p) return r3 ? null : fit();
    const o = insideOf(p, board.structures);   // inside a building: the view goes to the building, which is where the piece is not drawn
    const c = o ? P(o.at.x + o.w / 2, o.at.y + o.h / 2) : P(p.at.x + .5, p.at.y + .5);
    view.cx = c[0]; view.cy = c[1] - 10; view.w = Math.min(view.w, HW * 2 * 7.5);
    if (r3) { const g = groundOfView(view.cx, view.cy); r3.focus(g.x, g.y, view.w * WORLD_PER_PX); } else apply();
    return o;
  }
  function draw() {
    if (!board) return;
    const r = sceneSVG(board, { sel, me, id: "mb", reach });
    svg.innerHTML = r.markup;
    cutBoardArt(svg, draw);   // a creature drawing's white page comes off once it is cut (cutout.js)
    box = r.box;
    labels = tileLabels(board, me);
    if (!fitted) { fitted = true; if (container.clientWidth < 600 && me) centerOnMe(me); else fit(); }
    else if (!touched) fit();
    else apply();
  }
  const tileOf = (el) => {
    const n = el && el.closest ? el.closest("polygon.top") : null;
    return n ? { x: Number(n.dataset.x), y: Number(n.dataset.y) } : null;
  };
  const showTip = (t, cx, cy) => {
    const lab = t && labels.get(K(t.x, t.y));
    if (!lab) return hideTip();
    tip.textContent = lab; tip.hidden = false;   // a quiet readout in the board's corner, never over what you're pointing at
    const hov = svg.querySelector(".hover");
    if (hov) hov.setAttribute("points", pts(top(t.x, t.y)));
  };
  function hideTip() { tip.hidden = true; const hov = svg.querySelector(".hover"); if (hov) hov.setAttribute("points", ""); }

  // pointer: drag to pan, pinch to zoom, hover / right-click / long-press for a tile's name, click to select
  let down = null, panned = false, press = null, pinned = false, longFired = false;
  const touches = new Map();
  let pinch0 = null;
  svg.addEventListener("pointerdown", (e) => {
    touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (touches.size === 2) { const [a, b] = [...touches.values()]; pinch0 = { d: Math.hypot(a.x - b.x, a.y - b.y), w: view.w }; clearTimeout(press); down = null; return; }
    down = { x: e.clientX, y: e.clientY, cx: view.cx, cy: view.cy }; panned = false; longFired = false; pinned = false; hideTip();
    if (e.pointerType !== "mouse") { const t = tileOf(e.target), cx = e.clientX, cy = e.clientY; clearTimeout(press); press = setTimeout(() => { if (t && !panned) { longFired = true; pinned = true; showTip(t, cx, cy); } }, LONG_PRESS_MS); }
  });
  svg.addEventListener("pointermove", (e) => {
    if (touches.has(e.pointerId)) touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pinch0 && touches.size === 2) { const [a, b] = [...touches.values()]; const d = Math.hypot(a.x - b.x, a.y - b.y); view.w = Math.min(1400, Math.max(220, pinch0.w * pinch0.d / Math.max(1, d))); touched = true; apply(); return; }
    if (down && (e.buttons || e.pointerType !== "mouse")) {
      const dx = e.clientX - down.x, dy = e.clientY - down.y;
      if (Math.hypot(dx, dy) > 5) { panned = true; touched = true; clearTimeout(press); svg.classList.add("dragging"); const k = view.w / Math.max(1, svg.clientWidth); view.cx = down.cx - dx * k; view.cy = down.cy - dy * k; apply(); hideTip(); }
      return;
    }
    if (e.pointerType === "mouse" && !pinned) { const t = tileOf(e.target); t ? showTip(t, e.clientX, e.clientY) : hideTip(); }
  });
  const end = (e) => {
    touches.delete(e.pointerId); if (touches.size < 2) pinch0 = null;
    clearTimeout(press); svg.classList.remove("dragging");
    if (down && !panned && !longFired && onSelect) { const t = tileOf(e.target); t ? onSelect(t.x, t.y) : onSelect(null, null); }
    down = null;
  };
  svg.addEventListener("pointerup", end);
  svg.addEventListener("pointercancel", end);
  svg.addEventListener("pointerleave", () => { if (!pinned) hideTip(); });
  svg.addEventListener("contextmenu", (e) => { const t = tileOf(e.target); if (t) { e.preventDefault(); pinned = true; showTip(t, e.clientX, e.clientY); } });
  // A plain wheel scrolls the page; Ctrl or Cmd + wheel zooms toward the pointer.
  const zoomAt = (k, cx, cy) => {
    const r = svg.getBoundingClientRect(), fx = (cx - r.left) / Math.max(1, r.width) - .5, fy = (cy - r.top) / Math.max(1, r.height) - .5, ar = r.height / Math.max(1, r.width);
    touched = true;
    const w = Math.min(1400, Math.max(220, view.w * k));
    view.cx += fx * (view.w - w); view.cy += fy * (view.w - w) * ar; view.w = w; apply();
  };
  svg.addEventListener("wheel", (e) => {
    if (!(e.ctrlKey || e.metaKey)) return;
    e.preventDefault(); hideTip();
    zoomAt(Math.exp(Math.max(-25, Math.min(25, e.deltaY * (e.deltaMode === 1 ? 16 : 1))) * .008), e.clientX, e.clientY);
  }, { passive: false });
  // ---- the 3D view (public/js/board3d.js): loaded when first wanted, a second renderer of the same data. What the person has selected, the tiles they may move to and where the
  // view is looking and how far in carry over both ways; a tap there is this board's own onSelect (so a tap does what it does in 2D). The SVG stays in the page, hidden.
  const syncBtn = () => { if (btn3) btn3.setAttribute("aria-pressed", want3 ? "true" : "false"); };
  const tip3 = (t) => { if (t && !pinned3) showTip(t); else if (!t && !pinned3) hideTip(); };
  async function enter3D() {
    const mine = ++token;
    let v = null;
    try {
      const mod = await import("/js/board3d.js");
      if (mine !== token) return;
      v = await mod.createBoard3D(container, {
        onSelect: (x, y) => { pinned3 = false; hideTip(); if (onSelect) onSelect(x, y); },
        onHover: tip3,
        onLongPress: (t) => { if (t && labels.get(K(t.x, t.y))) { pinned3 = true; showTip(t); } },
        onLost: () => { if (want3) { want3 = false; syncBtn(); leave3D(); } },   // the browser took the GL context: back to the 2D board
      });
    } catch (err) { console.error(err); if (mine === token) { want3 = false; syncBtn(); } return; }
    if (mine !== token) { v.destroy(); return; }
    r3 = v;
    if (board && !fitted) draw();   // the 2D draw is what fits the view the first time; the 3D view starts where it looks
    const g = groundOfView(view.cx, view.cy);
    r3.setView({ x: g.x, y: g.y, w: view.w * WORLD_PER_PX });
    if (sel && sel.structure != null) r3.selectStructure(sel.structure); else if (sel) r3.select(sel.x, sel.y);
    r3.setReach(reach);
    if (board) { labels = tileLabels(board, me); r3.setData(board, me); }
    svg.style.display = "none"; hideTip(); container.dataset.renderer = "webgl";
  }
  function leave3D() {
    token++;
    if (!r3) return;
    const v = r3.getView(); r3.destroy(); r3 = null; pinned3 = false;
    const c = viewOfGround(v.x, v.y); view.cx = c[0]; view.cy = c[1]; view.w = Math.min(1400, Math.max(220, v.w / WORLD_PER_PX)); touched = true;
    svg.style.display = ""; container.dataset.renderer = "svg"; hideTip();
    draw();
  }
  ctl.addEventListener("click", (e) => {
    const b = e.target.closest("button[data-ctl]"); if (!b) return;
    if (b.dataset.ctl === "3d") {
      want3 = !want3; writePref(want3); syncBtn();
      if (want3) enter3D(); else leave3D();
      return;
    }
    const r = svg.getBoundingClientRect();
    if (b.dataset.ctl === "me") { const o = centerOnMe(me); if (o && onInside) onInside(o); }
    else if (r3) r3.zoom(b.dataset.ctl === "in" ? 0.75 : 1.33);
    else zoomAt(b.dataset.ctl === "in" ? 0.75 : 1.33, r.left + r.width / 2, r.top + r.height / 2);
  });
  const ro = typeof ResizeObserver === "function" ? new ResizeObserver(() => { if (fitted && !r3) (touched ? apply() : fit()); }) : null;
  ro && ro.observe(container);
  if (btn3 && readPref()) { want3 = true; syncBtn(); enter3D(); }

  return {
    get mode() { return r3 ? "webgl" : "svg"; },
    get three() { return r3; },   // the 3D view while it is on (the browser tests read its camera)
    setData(b, meKey) {
      board = b; me = meKey || me;
      if (!r3) return draw();
      if (!fitted) { draw(); const g = groundOfView(view.cx, view.cy); r3.setView({ x: g.x, y: g.y, w: view.w * WORLD_PER_PX }); }   // 3D was on before the first data: fit as 2D does
      labels = tileLabels(board, me); r3.setData(board, me);
    },
    setMe(key) { me = key; if (r3) r3.setMe(key); else draw(); },
    select(x, y) { sel = x == null ? null : { x, y }; if (r3) r3.select(x, y); else draw(); },
    selectStructure(id, center) {
      sel = id == null ? null : { structure: id };
      const o = center && board && (board.structures || []).find((q) => q.id === id);
      if (o) { touched = true; const c = P(o.at.x + o.w / 2, o.at.y + o.h / 2); view.cx = c[0]; view.cy = c[1] - 10; view.w = Math.min(view.w, HW * 2 * 7.5); }
      if (r3) { r3.selectStructure(id); if (o) { const g = groundOfView(view.cx, view.cy); r3.focus(g.x, g.y, view.w * WORLD_PER_PX); } } else draw();
    },
    setReach(tiles) { const k = (a) => a.map((t) => t.x + "," + t.y).join(";"); if (k(tiles) === k(reach)) return; reach = tiles; if (r3) r3.setReach(tiles); else draw(); },
    screenPos(x, y) { if (r3) return r3.screenPos(x, y); const n = svg.querySelector(`polygon.top[data-x="${x}"][data-y="${y}"]`), b = n && n.getBoundingClientRect(); return b ? { x: b.left + b.width / 2, y: b.top + b.height / 2 } : null; },
    recenter(key) { centerOnMe(key || me); },
    destroy() { token++; if (r3) { r3.destroy(); r3 = null; } ro && ro.disconnect(); svg.remove(); tip.remove(); ctl.remove(); },
  };
}
