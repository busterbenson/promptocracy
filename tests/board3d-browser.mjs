// The 3D board in real Chromium (tests/browser-board3d.py): the toggle is off by default and remembered, turning it on swaps the SVG for a WebGL canvas drawn from the same board data,
// a tap does what the same tap does in 2D, the camera orbits but never goes under the board, nothing is drawn while nothing changes, and with WebGL gone there is no toggle.
// A real `wrangler dev` on a throwaway LOCAL D1; the game is the fixture `stacked` with a 4x4 House (anchor -4,-4), a Pancake, a Flower, and two pieces (Ana, Bo).
// Set BOARD3D_SHOTS=<dir> to keep the screenshots. Run: node tests/board3d-browser.mjs
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdirSync, readFileSync } from "node:fs";
import { ROOT, createGame, d1, join, migrate, newState, r2Put, startPlaying, startRulesStub, startServer, freePort, PYTHON } from "./lib.mjs";
import { artCutKey, artKey } from "../src/lib/art.js";
import { cutBytes } from "../src/lib/art-cut.js";
import { CUT_VERSION } from "../public/js/cutout.js";

const shots = process.env.BOARD3D_SHOTS || "";
if (shots) mkdirSync(shots, { recursive: true });
const state = newState();
let srv = null, stub = null, failed = false;
try {
  migrate(state);
  const cat = JSON.parse(readFileSync(ROOT + "/tests/fixtures/games/stacked/catalog.json", "utf8"));
  // the catalog's drawings are the real ones (tests/fixtures/drawings). The Pancake and the House have a stored cut, as the live API sends it; the sleeping Pancake is a real drawing LEFT UNCUT (the
  // board cuts it in the browser, and the 3D view must wait for that cut and use it); the Grass is a tile's drawing.
  const real = { C2: ["C12-pancake.jpg", "creature", true], C3: ["C8-doomscroll.jpg", "creature", false], S1: ["S1-house.jpg", "structure", true], T1: ["T1-grass.jpg", "tile", false] };
  for (const [id, [f, kind, cutIt]] of Object.entries(real)) {
    const bytes = readFileSync(`${ROOT}/tests/fixtures/drawings/${f}`), key = cat.find((e) => e.id === id).art.default;
    r2Put(state, artKey(key), bytes, "image/jpeg");
    d1(state, `INSERT OR IGNORE INTO art_objects (hash, size_bytes, content_type, model, created_at) VALUES ('${key}', ${bytes.length}, 'image/jpeg', 'flux', '2026-11-10T18:00:00.000Z')`);
    if (!cutIt) continue;
    const r = cutBytes(new Uint8Array(bytes), kind);
    if (r.state !== "done") throw new Error(`fixture ${f} cut ${r.state}`);
    r2Put(state, artCutKey(key), r.png, "image/png");
    const s = r.stance;
    d1(state, `INSERT OR REPLACE INTO art_cuts (hash, version, state, w, h, cx, cy, rx, top, front, cleared, figure, created_at) VALUES ('${key}', ${CUT_VERSION}, 'done', ${s.w}, ${s.h}, ${s.cx}, ${s.cy}, ${s.rx}, ${s.top}, ${s.front}, ${r.cleared ?? 0}, ${r.figure ?? 0}, '2026-11-10T18:00:00.000Z')`);
  }
  stub = await startRulesStub(await freePort(), { "/busterbenson/stacked/main/RULES.md": readFileSync(ROOT + "/tests/fixtures/games/stacked/RULES.md", "utf8") });
  const g = await createGame(state, { slug: "stacked", name: "Stacked", repo: "busterbenson/stacked", rulesBase: stub.base });
  srv = await startServer(state, await freePort(), ["DEV_MODE=1", `RULES_BASE_URL=${stub.base}`]);
  const ana = await join(srv.base, "stacked", g.code, { email: "ana@example.com", name: "Ana", color: "teal" });
  await join(srv.base, "stacked", g.code, { email: "bo@example.com", name: "Bo", color: "cobalt" });
  startPlaying(state, "stacked");
  const gid = d1(state, "SELECT id FROM games WHERE slug = 'stacked'")[0].id;
  const set = (x, y, e) => `UPDATE tiles SET entry_id = '${e}' WHERE game_id = '${gid}' AND x = ${x} AND y = ${y}`;
  d1(state, [
    // Ana (you) on Grass at 0,0; Bo on Grass at 2,-1; a 4x4 House at -4,-4 (its tiles -4..-1); a Pancake on Grass at 1,2; a Flower (1x1, not a building) on Grass at 2,2
    `UPDATE players SET x = 0, y = 0, z = 0 WHERE game_id = '${gid}' AND display_name = 'Ana'`, `UPDATE players SET x = 2, y = -1, z = 0 WHERE game_id = '${gid}' AND display_name = 'Bo'`,
    `INSERT INTO structures (game_id, entry_id, x, y, z, w, h, placed_day) VALUES ('${gid}', 'S1', -4, -4, 0, 4, 4, 1)`,
    `INSERT INTO structures (game_id, entry_id, x, y, z, w, h, placed_day) VALUES ('${gid}', 'S2', 2, 2, 0, 1, 1, 1)`,
    `INSERT INTO creatures (game_id, entry_id, x, y, z, hearts, rests_night, appeared_day) VALUES ('${gid}', 'C2', 1, 2, 0, 3, NULL, 1)`,
    `INSERT INTO creatures (game_id, entry_id, x, y, z, hearts, rests_night, appeared_day) VALUES ('${gid}', 'C3', -1, 2, 0, 3, ${d1(state, `SELECT day FROM games WHERE id = '${gid}'`)[0].day}, 1)`,
    set(0, 0, "T1"), set(2, -1, "T1"), set(1, 2, "T1"), set(2, 2, "T1"), set(1, 0, "T1"), set(-1, 2, "T1"), set(3, 3, "T1"),
  ].join("; "));
  const cookie = [...ana.jar].find(([k]) => k === "s|/stacked")[1];
  const r = await promisify(execFile)(PYTHON, [ROOT + "/tests/browser-board3d.py", srv.base, shots || "-", cookie], { timeout: 280000, maxBuffer: 1 << 24 }).catch((e) => ({ stdout: (e.stdout || "") + (e.stderr || "").slice(-1500), failed: true }));
  process.stdout.write(r.stdout); if (r.failed) failed = true;
} catch (e) {
  failed = true; console.log("  FAIL  harness error:", e?.stack || e);
  if (srv) console.log(srv.log().slice(-2500));
} finally {
  await srv?.stop(); await stub?.stop();
}
process.exit(failed ? 1 : 0);
