// The 3D board (level 1): a second renderer of the same /api/board data, with three.js (vendored, public/js/three.module.js). Loaded only when a viewer presses "3D".
// The tiles are blocks (one InstancedMesh); structures, creatures and pieces are their existing flat art stood up as pictures that turn to face the camera and stand on their
// tile (the z-buffer orders them; a see-through edge is cut by alphaTest, never a hole). What goes where is board3d-scene.js (pure, tested without WebGL); this file only
// draws it and moves the camera. Ground level only (z = 0), like the SVG board. A tap resolves to a tile and calls the board's own onSelect: no move logic is here.
//   const v = await createBoard3D(container, { onSelect(x, y), onHover(tile), onLongPress(tile), onLost() })
//   v.setData(board, meKey)  v.select(x, y)  v.selectStructure(id)  v.setReach(tiles)  v.screenPos(x, y)  v.getView() / v.setView({ x, y, w })  v.focus(x, y, w)  v.zoom(k)
//   v.resetTilt()  v.destroy()
// Renders on demand: a frame is drawn only when something changed (data, camera, a picture arriving), at most devicePixelRatio 2.
import * as THREE from "/js/three.module.js";
import { pieceSVG, cutBoardArt, creatureArtSVG, structureArtSVG } from "/js/pieces.js";
import { scene3D, WORLD_PER_PX, SLAB, tileAtWorld, fitCard } from "/js/board3d-scene.js";

const LONG_PRESS_MS = 500, DEG = Math.PI / 180;
const EL_MIN = 10 * DEG, EL_MAX = 82 * DEG, EL_START = 42 * DEG;   // from near eye level to almost straight down; never under the board
const W_MIN = 220 * WORLD_PER_PX, W_MAX = 1400 * WORLD_PER_PX;     // the visible width in tiles: the 2D board's 220 .. 1400 units
const TEX = 4;                                                       // texture pixels per drawing unit for a drawing made here (a piece, a plate)
const K = (x, y) => x + "," + y;

// ---- the page's colours (theme.css), read as the browser resolves them so light, dark and the data-theme override all work
function readTheme() {
  const cs = getComputedStyle(document.documentElement), v = (n) => cs.getPropertyValue(n).trim();
  const cv = document.createElement("canvas"); cv.width = cv.height = 1;
  const cx = cv.getContext("2d", { willReadFrequently: true });
  const px = (...layers) => {   // layers of [css colour, alpha] painted over each other; the pixel it makes
    cx.clearRect(0, 0, 1, 1);
    for (const [c, a = 1] of layers) { cx.globalAlpha = a; cx.fillStyle = c; cx.fillRect(0, 0, 1, 1); }
    const d = cx.getImageData(0, 0, 1, 1).data;
    return [d[0], d[1], d[2]];
  };
  const hex = (rgb) => "#" + rgb.map((n) => n.toString(16).padStart(2, "0")).join("");
  const col = (rgb) => new THREE.Color().setRGB(rgb[0] / 255, rgb[1] / 255, rgb[2] / 255, THREE.SRGBColorSpace);
  const sea = px([v("--sea") || "#E3ECEB"]), seaLine = px([v("--sea-line") || "#C9D7D6"]);
  const mid = (a, b, t) => a.map((n, i) => Math.round(n * (1 - t) + b[i] * t));
  const fog1 = mid(sea, seaLine, 0.85), fog2 = mid(sea, seaLine, 0.4);
  const T = {
    sea: col(sea), land: col(px([v("--land") || "#F4EEDF"])), foam: col(px([v("--foam") || "#F5FAF8"])), fog1: col(fog1), fog2: col(fog2),
    accent: col(px([v("--accent") || "#6B50A4"])), ink: v("--ink") || "#18202B", outline: hex(px([v("--outline") || "#18202B"])), surface: hex(px([v("--surface") || "#F7F9F7"])), line: hex(px([v("--line") || "#C3D0CF"])),
  };
  T.key = [sea, T.outline, T.surface, T.ink].join("|");
  return T;
}
const lin = (n) => new THREE.Color().setRGB(n, n, n, THREE.SRGBColorSpace);

// ---- pictures: a texture and a coarse alpha mask (a tap on a see-through part of a picture goes to the tile behind it, as in 2D where a figure never takes a tap)
function maskOf(src, w, h) {
  const mw = Math.max(4, Math.min(64, Math.round(w))), mh = Math.max(4, Math.min(64, Math.round(h * mw / Math.max(1, w))));
  const cv = Object.assign(document.createElement("canvas"), { width: mw, height: mh }), cx = cv.getContext("2d", { willReadFrequently: true });
  cx.drawImage(src, 0, 0, mw, mh);
  const d = cx.getImageData(0, 0, mw, mh).data, a = new Uint8Array(mw * mh);
  for (let i = 0; i < a.length; i++) a[i] = d[i * 4 + 3];
  return { w: mw, h: mh, a };
}
const loadImage = (src) => new Promise((res, rej) => { const img = new Image(); img.onload = () => res(img); img.onerror = () => rej(new Error("image")); img.src = src; });

export async function createBoard3D(container, { onSelect, onHover, onLongPress, onLost } = {}) {
  const canvas = document.createElement("canvas");
  canvas.className = "board3d";
  canvas.setAttribute("role", "img");
  canvas.setAttribute("aria-label", "The island in 3D: blocks on an endless sea, with the players' pieces. The same tiles are listed below the board for keyboard and screen reader use.");
  container.insertBefore(canvas, container.firstChild);
  let renderer;
  try { renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false, powerPreference: "low-power" }); }
  catch (err) { canvas.remove(); throw err; }   // the toggle's check passed but this context failed: leave no blank canvas over the 2D board
  renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
  const scene = new THREE.Scene();
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 400);
  const aniso = Math.min(4, renderer.capabilities.getMaxAnisotropy());
  let T = readTheme(), destroyed = false, drawn = 0;
  renderer.setClearColor(T.sea);

  let board = null, me = null, sel = null, selStructure = null, reach = [], data = null;
  // the camera: where it looks on the ground (X, Z), which way round (az, 0 = from the south-west as on the 2D board), how high (el) and how many tiles across the view shows (w)
  const view = { x: 0, z: 0, az: 0, el: EL_START, w: 14 };

  // ---- geometry and materials shared by every rebuild
  const geoBox = new THREE.BoxGeometry(0.985, SLAB, 0.985).translate(0, -SLAB / 2, 0);
  {   // a block's faces are shaded as the 2D slab's are: west a little, south more, the top not at all (a face's light is baked, so orbiting never changes a face's colour)
    const shade = [0.78, 0.87, 1, 0.5, 0.7, 0.8], col = [];   // +x, -x, +y, -y, +z, -z
    for (const s of shade) { const c = lin(s); for (let i = 0; i < 4; i++) col.push(c.r, c.g, c.b); }
    geoBox.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
  }
  const geoFlat = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
  const geoCard = new THREE.PlaneGeometry(1, 1);
  const frames = new Map();
  const frame = (w, h, t) => {   // a flat rectangular ring, outer w by h, t thick, lying on the ground
    const k = [w, h, t].join("|");
    if (!frames.has(k)) {
      const s = new THREE.Shape(); s.moveTo(-w / 2, -h / 2); s.lineTo(w / 2, -h / 2); s.lineTo(w / 2, h / 2); s.lineTo(-w / 2, h / 2); s.closePath();
      const hole = new THREE.Path(); hole.moveTo(-w / 2 + t, -h / 2 + t); hole.lineTo(-w / 2 + t, h / 2 - t); hole.lineTo(w / 2 - t, h / 2 - t); hole.lineTo(w / 2 - t, -h / 2 + t); hole.closePath();
      s.holes.push(hole);
      frames.set(k, new THREE.ShapeGeometry(s).rotateX(-Math.PI / 2));
    }
    return frames.get(k);
  };
  const mats = [];
  const mat = (m) => { mats.push(m); return m; };
  let shadowTex = null;
  const shadowTexture = () => {
    if (shadowTex) return shadowTex;
    const cv = Object.assign(document.createElement("canvas"), { width: 64, height: 64 }), cx = cv.getContext("2d");
    const g = cx.createRadialGradient(32, 32, 0, 32, 32, 32);
    g.addColorStop(0, "rgba(0,0,0,.55)"); g.addColorStop(0.6, "rgba(0,0,0,.34)"); g.addColorStop(1, "rgba(0,0,0,0)");
    cx.fillStyle = g; cx.fillRect(0, 0, 64, 64);
    shadowTex = new THREE.CanvasTexture(cv); shadowTex.colorSpace = THREE.SRGBColorSpace;
    return shadowTex;
  };

  // ---- the content, rebuilt from the data (cheap: a few hundred objects); textures live in `tex` for the view's life
  const tex = new Map();   // key -> Promise<{ texture, mask }>
  const texture = (key, make) => {
    if (!tex.has(key)) tex.set(key, make().then(({ source, w, h }) => {
      const t = source instanceof HTMLCanvasElement ? new THREE.CanvasTexture(source) : new THREE.Texture(source);
      t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = aniso; t.needsUpdate = true;
      return { texture: t, mask: maskOf(source, w, h), aspect: w / Math.max(1, h) };
    }).catch(() => null));
    return tex.get(key);
  };
  const imageTexture = (href) => texture("img|" + href, async () => { const img = await loadImage(href); return { source: img, w: img.naturalWidth, h: img.naturalHeight }; });
  const svgTexture = (key, svg, w, h) => texture(key, async () => {
    const img = await loadImage("data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg));
    const cv = Object.assign(document.createElement("canvas"), { width: Math.max(8, Math.round(w)), height: Math.max(8, Math.round(h)) });
    cv.getContext("2d").drawImage(img, 0, 0, cv.width, cv.height);
    return { source: cv, w: cv.width, h: cv.height };
  });
  const pieceTexture = (b) => {
    const p = b.piece, box = p.box, c = p.color;
    const key = ["piece", p.key, c ? [c.main || c.hex, c.shade, c.tint, c.deep].join("|") : "-", p.mirrored, p.state, T.outline].join("|");
    const inner = pieceSVG({ shape: p.shape, color: c, mirrored: p.mirrored, state: p.state, part: "art" }).replace(/var\(--outline\)/g, T.outline);
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${box.x.toFixed(2)} ${box.y.toFixed(2)} ${box.w.toFixed(2)} ${box.h.toFixed(2)}" width="${box.w * TEX}" height="${box.h * TEX}">${inner}</svg>`;
    return svgTexture(key, svg, box.w * TEX, box.h * TEX);
  };
  const markerTexture = (b) => {   // a plate with a letter (a structure nobody has drawn, a creature with no figure): drawn here, in the page's colours
    const m = b.marker, k = WORLD_PER_PX, ux = (v) => v / k;
    const key = ["marker", b.kind, m.letter, m.r, m.cy, T.key].join("|");
    return texture(key, async () => {
      const w = Math.round(ux(b.rect.r - b.rect.l) * TEX), h = Math.round(ux(b.rect.t - b.rect.b) * TEX);
      const cv = Object.assign(document.createElement("canvas"), { width: w, height: h }), cx = cv.getContext("2d");
      cx.translate(-ux(b.rect.l) * TEX, ux(b.rect.t) * TEX); cx.scale(TEX, TEX);   // drawing units, origin on the ground point
      if (b.kind === "structure") { cx.fillStyle = "rgba(0,0,0,.18)"; cx.beginPath(); cx.ellipse(0, 0, m.r * 1.05, m.r * 0.45, 0, 0, 7); cx.fill(); }
      cx.fillStyle = T.surface; cx.strokeStyle = T.ink; cx.lineWidth = b.kind === "structure" ? 2 : 1.6;
      cx.beginPath(); cx.arc(0, m.cy, m.r, 0, 7); cx.fill(); cx.stroke();
      cx.fillStyle = T.ink; cx.font = `700 ${(m.r * 1.1).toFixed(1)}px ui-monospace, Menlo, monospace`; cx.textAlign = "center"; cx.textBaseline = "alphabetic";
      cx.fillText(m.letter, 0, m.cy + m.r * 0.38);
      return { source: cv, w, h };
    });
  };
  const zTexture = () => texture("z|" + T.ink, async () => {
    const cv = Object.assign(document.createElement("canvas"), { width: 64, height: 64 }), cx = cv.getContext("2d");
    cx.fillStyle = T.ink; cx.font = "italic 700 52px ui-monospace, Menlo, monospace"; cx.textAlign = "center"; cx.fillText("z", 32, 50);
    return { source: cv, w: 64, h: 64 };
  });

  const content = new THREE.Group();
  scene.add(content);
  let blocks = null, blockTiles = [], pickables = [], rigs = [], dirty = false, raf = 0, artMeshes = 0;
  const request = () => { if (destroyed || dirty) return; dirty = true; raf = requestAnimationFrame(() => { dirty = false; draw(); }); };
  const clear = () => {
    for (const o of [...content.children]) {
      content.remove(o);
      o.traverse((n) => { if (n.isInstancedMesh) n.dispose(); });
    }
    for (const m of mats.splice(0)) { m.dispose(); }
    pickables = []; rigs = []; artMeshes = 0;
  };
  const instanced = (geo, material, n) => { const m = new THREE.InstancedMesh(geo, material, n); m.frustumCulled = false; return m; };
  const at = (mesh, i, x, y, z, sx = 1, sy = 1, sz = 1) => { const mx = new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion(), new THREE.Vector3(sx, sy, sz)); mesh.setMatrixAt(i, mx); };

  function rebuild() {
    if (destroyed) return;
    clear();
    if (!board) { request(); return; }
    data = scene3D(board, { me });
    const sea = new THREE.Mesh(geoFlat, mat(new THREE.MeshBasicMaterial({ color: T.sea })));
    sea.scale.set(400, 1, 400); sea.position.y = -SLAB - 0.002; content.add(sea);
    const n = data.tiles.length;
    // the foam round each block, and the fog beyond it: flat on the sea
    const foam = instanced(geoFlat, mat(new THREE.MeshBasicMaterial({ color: T.foam })), n);
    data.tiles.forEach((t, i) => at(foam, i, t.x + 0.5, -SLAB + 0.001, -(t.y + 0.5), 1.32, 1, 1.32));
    content.add(foam);
    for (const level of [2, 1]) {
      const list = data.fog.filter((f) => f.level === level);
      if (!list.length) continue;
      const fog = instanced(geoFlat, mat(new THREE.MeshBasicMaterial({ color: level === 1 ? T.fog1 : T.fog2 })), list.length);
      list.forEach((f, i) => at(fog, i, f.x + 0.5, -SLAB + 0.002, -(f.y + 0.5)));
      content.add(fog);
    }
    // the blocks
    blocks = instanced(geoBox, mat(new THREE.MeshBasicMaterial({ vertexColors: true })), Math.max(1, n));
    blocks.frustumCulled = false; blockTiles = data.tiles;
    data.tiles.forEach((t, i) => { at(blocks, i, t.x + 0.5, 0, -(t.y + 0.5)); blocks.setColorAt(i, T.land); });
    blocks.count = n; blocks.instanceMatrix.needsUpdate = true; if (blocks.instanceColor) blocks.instanceColor.needsUpdate = true;
    content.add(blocks);
    // a tile entry's drawing on its block's top
    const arts = new Map();
    for (const t of data.tiles) if (t.art) arts.set(t.art, [...(arts.get(t.art) || []), t]);
    const built = data.tiles;   // this build's tiles: a drawing that arrives after a newer build is that build's to draw, not this one's
    for (const [href, list] of arts) imageTexture(href).then((r) => {
      if (!r || destroyed || built !== blockTiles) return;
      const m = instanced(geoFlat, mat(new THREE.MeshBasicMaterial({ map: r.texture })), list.length);
      list.forEach((t, i) => at(m, i, t.x + 0.5, 0.004, -(t.y + 0.5), 0.985, 1, 0.985));
      m.instanceMatrix.needsUpdate = true; content.add(m); artMeshes++; request();
    });
    // a ring in each piece's colour on its tile, the pick, the reach
    for (const r of data.rims) { const m = new THREE.Mesh(frame(0.86, 0.86, 0.1), mat(new THREE.MeshBasicMaterial({ color: new THREE.Color(r.hex), side: THREE.DoubleSide }))); m.position.set(r.x + 0.5, 0.008, -(r.y + 0.5)); content.add(m); }
    if (reach.length) {
      const m = instanced(geoFlat, mat(new THREE.MeshBasicMaterial({ color: T.accent, transparent: true, opacity: 0.3, depthWrite: false })), reach.length);
      reach.forEach((t, i) => at(m, i, t.x + 0.5, 0.006, -(t.y + 0.5), 0.8, 1, 0.8));
      m.instanceMatrix.needsUpdate = true; content.add(m);
    }
    const selMat = () => mat(new THREE.MeshBasicMaterial({ color: T.accent, side: THREE.DoubleSide }));
    const so = selStructure != null ? data.billboards.find((b) => b.kind === "structure" && b.id === selStructure) : null;
    if (so) { const f = so.footprint, m = new THREE.Mesh(frame(f.w * 0.98, f.h * 0.98, 0.1), selMat()); m.position.set(f.x + f.w / 2, 0.012, -(f.y + f.h / 2)); content.add(m); }
    else if (sel && sel.x != null) { const m = new THREE.Mesh(frame(0.94, 0.94, 0.1), selMat()); m.position.set(sel.x + 0.5, 0.012, -(sel.y + 0.5)); content.add(m); }

    // the pictures
    for (const b of data.billboards) {
      const g = new THREE.Group(); g.rotation.order = "YXZ"; g.position.set(b.foot.x, 0, -b.foot.y);
      const lift = Math.max(0, -b.rect.b);   // the part of a figure that reaches below its foot point is stood up so it never sinks into the block
      const rig = { b, g, lift, base: new THREE.Vector3(b.foot.x, 0, -b.foot.y) };
      rigs.push(rig); content.add(g);
      if (b.shadow) {
        const s = new THREE.Mesh(geoFlat, mat(new THREE.MeshBasicMaterial({ map: shadowTexture(), transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1 })));
        s.scale.set(b.shadow * 2, 1, b.shadow * 2); s.position.set(b.foot.x, 0.005, -b.foot.y); s.renderOrder = -1; content.add(s);
      }
      const made = b.piece ? pieceTexture(b) : b.marker ? markerTexture(b) : imageTexture(b.image.href);
      made.then((r) => {
        if (!r || destroyed || !content.children.includes(g)) return;
        const m = new THREE.Mesh(geoCard, mat(new THREE.MeshBasicMaterial({ map: r.texture, alphaTest: 0.45, side: THREE.DoubleSide, alphaToCoverage: true })));
        const f = fitCard(b.rect, r.aspect, b.image && b.image.fit);   // an uncut drawing keeps its shape in its box, as the SVG's preserveAspectRatio does
        m.scale.set(f.w, f.h, 1); m.position.set(f.x, f.y + lift, 0);
        m.userData = { rig, mask: r.mask }; g.add(m); pickables.push(m);
        if (b.zmark) zTexture().then((z) => {
          if (!z || destroyed || !content.children.includes(g)) return;
          const zm = new THREE.Mesh(geoCard, mat(new THREE.MeshBasicMaterial({ map: z.texture, transparent: true, depthWrite: false })));
          zm.scale.set(0.34, 0.34, 1); zm.position.set(b.zmark.x + 0.1, b.zmark.y + lift + 0.1, 0.02); zm.renderOrder = 2; g.add(zm); request();
        });
        request();
      });
    }
    request();
    // a drawing that is not cut yet is cut once (the same cut the 2D board makes), then the pictures are made again from the cut one
    const holder = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    holder.innerHTML = (board.creatures || []).map((c) => c.at.z === 0 ? creatureArtSVG(c, { part: "art" }) || "" : "").join("") + (board.structures || []).map((o) => o.at.z === 0 ? structureArtSVG(o) || "" : "").join("");
    cutBoardArt(holder, rebuild);
  }

  // ---- the camera
  const horiz = () => ({ x: -Math.SQRT1_2 * Math.cos(view.az) + Math.SQRT1_2 * Math.sin(view.az), z: Math.SQRT1_2 * Math.cos(view.az) + Math.SQRT1_2 * Math.sin(view.az) });   // unit vector from the target to the camera, level
  function pose() {
    const w = Math.max(1, container.clientWidth), h = Math.max(1, container.clientHeight), hz = horiz(), c = Math.cos(view.el), s = Math.sin(view.el);
    const halfW = view.w / 2, halfH = halfW * h / w;
    camera.left = -halfW; camera.right = halfW; camera.top = halfH; camera.bottom = -halfH;
    camera.position.set(view.x + hz.x * c * 80, s * 80, view.z + hz.z * c * 80);
    camera.up.set(0, 1, 0); camera.lookAt(view.x, 0, view.z);
    camera.updateProjectionMatrix(); camera.updateMatrixWorld(true);
    return hz;
  }
  function draw() {
    if (destroyed) return;
    const w = container.clientWidth, h = container.clientHeight;
    if (w < 1 || h < 1) return;
    if (canvas.width !== Math.round(w * renderer.getPixelRatio()) || canvas.height !== Math.round(h * renderer.getPixelRatio())) renderer.setSize(w, h, false);
    const hz = pose(), yaw = Math.atan2(hz.x, hz.z), lean = -view.el;   // a picture faces the camera square on (turned to it, leaned back from its foot by the camera's height), so it is the size the 2D board draws it at any tilt and never goes thin
    for (const r of rigs) { r.g.rotation.set(lean, yaw, 0); r.g.position.set(r.base.x + hz.x * r.b.layer * 0.04, 0, r.base.z + hz.z * r.b.layer * 0.04); }
    renderer.render(scene, camera); drawn++;
  }
  const clampView = () => { view.el = Math.min(EL_MAX, Math.max(EL_MIN, view.el)); view.w = Math.min(W_MAX, Math.max(W_MIN, view.w)); };
  const rightVec = () => { const hz = horiz(); return { x: hz.z, z: -hz.x }; };
  function panBy(dxPx, dyPx) {
    const w = Math.max(1, container.clientWidth), per = view.w / w, r = rightVec(), hz = horiz();
    view.x -= r.x * dxPx * per; view.z -= r.z * dxPx * per;
    const f = dyPx * per / Math.sin(view.el);   // a step up the screen is this far across the ground
    view.x -= hz.x * f; view.z -= hz.z * f;
    request();
  }

  // ---- picking: what a tap or a hover is on
  const ray = new THREE.Raycaster(), ndc = new THREE.Vector2();
  function pick(cx, cy) {
    const r = canvas.getBoundingClientRect();
    if (!r.width || !r.height) return null;
    ndc.set(((cx - r.left) / r.width) * 2 - 1, -(((cy - r.top) / r.height) * 2 - 1));
    pose(); content.updateMatrixWorld(true);
    ray.setFromCamera(ndc, camera);
    for (const h of ray.intersectObjects(pickables, false)) {
      const { rig, mask } = h.object.userData;
      if (h.uv && mask && mask.a[Math.min(mask.h - 1, Math.floor((1 - h.uv.y) * mask.h)) * mask.w + Math.min(mask.w - 1, Math.floor(h.uv.x * mask.w))] < 70) continue;   // see-through: the tile behind it
      const b = rig.b;
      if (b.kind !== "structure") return { x: b.tile.x, y: b.tile.y, thing: b };
      const f = b.footprint, t = tileAtWorld(h.point.x, h.point.z);   // a structure: the tile of its footprint under where it was touched
      return { x: Math.min(f.x + f.w - 1, Math.max(f.x, t.x)), y: Math.min(f.y + f.h - 1, Math.max(f.y, t.y)), thing: b };
    }
    if (blocks) { const h = ray.intersectObject(blocks, false)[0]; if (h && h.instanceId != null && blockTiles[h.instanceId]) return { x: blockTiles[h.instanceId].x, y: blockTiles[h.instanceId].y }; }
    return null;
  }

  // ---- pointer: drag orbits, two fingers pan and pinch, wheel (with Ctrl or Cmd) zooms, a tap picks
  const pointers = new Map();
  let down = null, moved = false, press = 0, longFired = false, pinch0 = null;
  canvas.addEventListener("pointerdown", (e) => {
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    try { canvas.setPointerCapture(e.pointerId); } catch { /* a synthetic pointer has no capture */ }
    clearTimeout(press);
    if (pointers.size === 2) { const [a, b] = [...pointers.values()]; pinch0 = { d: Math.hypot(a.x - b.x, a.y - b.y), w: view.w, mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2 }; down = null; return; }
    down = { x: e.clientX, y: e.clientY, px: e.clientX, py: e.clientY, pan: e.button === 2 || e.shiftKey || e.ctrlKey, id: e.pointerId }; moved = false; longFired = false;
    if (e.pointerType !== "mouse" && onLongPress) { const cx = e.clientX, cy = e.clientY; press = setTimeout(() => { if (!moved) { longFired = true; onLongPress(pick(cx, cy)); } }, LONG_PRESS_MS); }
  });
  canvas.addEventListener("pointermove", (e) => {
    if (pointers.has(e.pointerId)) pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pinch0 && pointers.size === 2) {
      const [a, b] = [...pointers.values()], d = Math.hypot(a.x - b.x, a.y - b.y), mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
      panBy(mx - pinch0.mx, my - pinch0.my); pinch0.mx = mx; pinch0.my = my;
      view.w = pinch0.w * pinch0.d / Math.max(1, d); clampView(); request(); return;
    }
    if (down && down.id === e.pointerId && (e.buttons || e.pointerType !== "mouse")) {
      if (!moved && Math.hypot(e.clientX - down.x, e.clientY - down.y) > 5) { moved = true; clearTimeout(press); canvas.classList.add("dragging"); if (onHover) onHover(null); }
      if (moved) {
        const dx = e.clientX - down.px, dy = e.clientY - down.py; down.px = e.clientX; down.py = e.clientY;
        if (down.pan) panBy(dx, dy); else { view.az -= dx * 0.008; view.el += dy * 0.006; clampView(); request(); }
      }
      return;
    }
    if (e.pointerType === "mouse" && onHover) { const p = pick(e.clientX, e.clientY); onHover(p ? { x: p.x, y: p.y } : null); }
  });
  const end = (e) => {
    pointers.delete(e.pointerId); if (pointers.size < 2) pinch0 = null;
    clearTimeout(press); canvas.classList.remove("dragging");
    if (down && down.id === e.pointerId && !moved && !longFired && e.type === "pointerup" && onSelect) {
      const p = pick(e.clientX, e.clientY);
      p ? onSelect(p.x, p.y) : onSelect(null, null);
    }
    if (down && down.id === e.pointerId) down = null;
  };
  canvas.addEventListener("pointerup", end);
  canvas.addEventListener("pointercancel", end);
  canvas.addEventListener("pointerleave", () => { if (onHover) onHover(null); });
  canvas.addEventListener("contextmenu", (e) => e.preventDefault());
  canvas.addEventListener("wheel", (e) => {
    if (!(e.ctrlKey || e.metaKey)) return;   // a plain wheel scrolls the page
    e.preventDefault();
    view.w *= Math.exp(Math.max(-25, Math.min(25, e.deltaY * (e.deltaMode === 1 ? 16 : 1))) * 0.008); clampView(); request();
  }, { passive: false });

  const ro = typeof ResizeObserver === "function" ? new ResizeObserver(() => request()) : null;
  ro && ro.observe(container);
  const rethemeSoon = () => { const t = readTheme(); if (t.key === T.key) return; T = t; renderer.setClearColor(T.sea); rebuild(); };
  const mq = window.matchMedia ? window.matchMedia("(prefers-color-scheme: dark)") : null;
  mq && mq.addEventListener && mq.addEventListener("change", rethemeSoon);
  const mo = new MutationObserver(rethemeSoon);
  mo.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme", "class"] });
  canvas.addEventListener("webglcontextlost", (e) => { e.preventDefault(); if (onLost) onLost(); });

  return {
    canvas,
    setData(b, meKey) { board = b; me = meKey || me; rebuild(); },
    setMe(key) { me = key; rebuild(); },
    select(x, y) { sel = x == null ? null : { x, y }; selStructure = null; rebuild(); },
    selectStructure(id) { selStructure = id == null ? null : id; sel = null; rebuild(); },
    setReach(tiles) { reach = tiles; rebuild(); },
    /** The ground point (tiles) at the middle of the view and the tiles across it: what 2D <-> 3D carries over. */
    getView() { return { x: view.x, y: -view.z, w: view.w }; },
    setView({ x, y, w }) { view.x = x; view.z = -y; if (w) view.w = w; clampView(); request(); },
    focus(x, y, maxW) { view.x = x; view.z = -y; if (maxW) view.w = Math.min(view.w, maxW); clampView(); request(); },
    zoom(k) { view.w *= k; clampView(); request(); },
    resetTilt() { view.az = 0; view.el = EL_START; request(); },
    screenPos(x, y) {
      pose();
      const v = new THREE.Vector3(x + 0.5, 0, -(y + 0.5)).project(camera), r = canvas.getBoundingClientRect();
      return { x: r.left + (v.x + 1) / 2 * r.width, y: r.top + (1 - v.y) / 2 * r.height };
    },
    /** The camera's pose, for the tests. */
    pose: () => ({ az: view.az, el: view.el, w: view.w }),
    /** Draws now (the tests wait for pictures with this). */
    flush() { cancelAnimationFrame(raf); dirty = false; draw(); },
    stats: () => ({ billboards: pickables.length, wanted: rigs.length, tiles: blockTiles.length, tileArts: artMeshes, hrefs: rigs.filter((r) => r.b.image).map((r) => r.b.image.href), frames: drawn, width: canvas.width, height: canvas.height }),
    destroy() {
      destroyed = true; cancelAnimationFrame(raf); clearTimeout(press); ro && ro.disconnect(); mo.disconnect(); mq && mq.removeEventListener && mq.removeEventListener("change", rethemeSoon);
      clear(); for (const p of tex.values()) p.then((r) => r && r.texture.dispose()); if (shadowTex) shadowTex.dispose();
      for (const g of [geoBox, geoFlat, geoCard, ...frames.values()]) g.dispose();
      renderer.dispose(); canvas.remove();
    },
  };
}
