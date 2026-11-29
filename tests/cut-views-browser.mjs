// Every view shows the stored cut-out (rule 801.2) in real Chromium (tests/browser-cut-views.py): the board's Pancake and House stand by the stance the API sent
// and use the /cut address with no blob: made; the creature card, the Holds row (the Flower), the Workshop (the catalog card, an entry's page, a ticket's drawings),
// and the chat slip use the cut with object-fit: contain; a drawing with NO stored cut (the sleeping Pancake) still shows as before (cut in the browser). At 1280 and 390,
// light and dark. REAL Rickshaw drawings (tests/fixtures/drawings) cut by the Worker's own cutter (src/lib/art-cut.js) and stored the way ensureCut stores them; the
// game is the fixture `housed`. Set CUT_VIEW_SHOTS=<dir> to keep the screenshots. Run: node tests/cut-views-browser.mjs
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync } from "node:fs";
import { ROOT, createGame, d1, join, migrate, newState, r2Put, startPlaying, startRulesStub, startServer, freePort, PYTHON } from "./lib.mjs";
import { artCutKey, artKey, tmpCutKey, tmpKey } from "../src/lib/art.js";
import { cutBytes } from "../src/lib/art-cut.js";
import { CUT_VERSION } from "../public/js/cutout.js";

const shots = process.env.CUT_VIEW_SHOTS || "";
if (shots) mkdirSync(shots, { recursive: true });
const state = newState();
let srv = null, stub = null, failed = false;
const sha = (b) => createHash("sha256").update(b).digest("hex");
const FIX = (f) => readFileSync(`${ROOT}/tests/fixtures/drawings/${f}`);
try {
  migrate(state);
  const cat = JSON.parse(readFileSync(ROOT + "/tests/fixtures/games/housed/catalog.json", "utf8"));
  const keyOf = (id) => cat.find((e) => e.id === id).art.default;
  /** What ensureCut stores for a drawing: the picture, then the row that says it exists (the same columns). */
  const store = (hash, bytes, kind, saved) => {
    const r = cutBytes(new Uint8Array(bytes), kind);
    if (r.state !== "done") throw new Error(`fixture ${hash.slice(0, 8)} cut ${r.state}`);
    r2Put(state, saved ? artCutKey(hash) : tmpCutKey(hash), r.png, "image/png");
    const s = r.stance;
    d1(state, `INSERT OR REPLACE INTO art_cuts (hash, version, state, w, h, cx, cy, rx, top, front, cleared, figure, created_at) VALUES ('${hash}', ${CUT_VERSION}, 'done', ${s.w}, ${s.h}, ${s.cx}, ${s.cy}, ${s.rx}, ${s.top}, ${s.front}, ${r.cleared ?? 0}, ${r.figure ?? 0}, '2026-11-28T00:00:00.000Z')`);
  };
  // the catalog's drawings are the real ones: Pancake (cut), the sleeping Pancake (a real drawing LEFT UNCUT: the negative control), the House (cut), the Flower (cut)
  const real = { C2: ["C12-pancake.jpg", "creature", true], C3: ["C8-doomscroll.jpg", "creature", false], S1: ["S1-house.jpg", "structure", true], I1: ["I1-flower.jpg", "item", true] };
  for (const [id, [f, kind, cut]] of Object.entries(real)) {
    const bytes = FIX(f), key = keyOf(id);
    r2Put(state, artKey(key), bytes, "image/jpeg");
    d1(state, `INSERT OR IGNORE INTO art_objects (hash, size_bytes, content_type, model, created_at) VALUES ('${key}', ${bytes.length}, 'image/jpeg', 'flux', '2026-11-10T18:00:00.000Z')`);
    if (cut) store(key, bytes, kind, true);
  }
  stub = await startRulesStub(await freePort(), { "/busterbenson/housed/main/RULES.md": readFileSync(ROOT + "/tests/fixtures/games/housed/RULES.md", "utf8") });
  const g = await createGame(state, { slug: "housed", name: "Housed", repo: "busterbenson/housed", rulesBase: stub.base });
  srv = await startServer(state, await freePort(), ["DEV_MODE=1", `RULES_BASE_URL=${stub.base}`]);
  const ana = await join(srv.base, "housed", g.code, { email: "ana@example.com", name: "Ana", color: "teal" });
  await join(srv.base, "housed", g.code, { email: "bo@example.com", name: "Bo", color: "cobalt" });
  startPlaying(state, "housed");
  const gid = d1(state, "SELECT id FROM games WHERE slug = 'housed'")[0].id;
  const day = d1(state, `SELECT day FROM games WHERE id = '${gid}'`)[0].day;
  // Ana's draft W1 (a Flower, two drawings: the Pancake picture with a stored cut, the House picture with none) shows in her chat slip and her Workshop
  const w1 = (await ana.post("/housed/api/tickets", {})).data.ticket;
  const tid = d1(state, `SELECT id FROM tickets WHERE game_id = '${gid}' AND number = ${Number(w1.slice(1))}`)[0].id;
  const a = FIX("C12-pancake.jpg"), b = FIX("S1-house.jpg"), ha = sha(a), hb = sha(b);
  for (const [h, bytes, i] of [[hb, b, 1], [ha, a, 2]]) {
    r2Put(state, tmpKey(h), bytes, "image/jpeg");
    d1(state, `INSERT OR IGNORE INTO art_objects (hash, size_bytes, content_type, model, created_at) VALUES ('${h}', ${bytes.length}, 'image/jpeg', 'flux', '2026-11-28T00:00:00.000Z'); INSERT INTO art_refs (hash, game_id, ticket_id, entry_name, prompt, saved, is_default, created_at) VALUES ('${h}', '${gid}', '${tid}', 'Daisy', 'a daisy', 0, 0, '2026-11-28T00:0${i}:00.000Z')`);
  }
  store(ha, a, "item", false);
  d1(state, `UPDATE tickets SET drafted = 1, title = 'A daisy', brief = 'A daisy.', makes = '${JSON.stringify([{ kind: "entry", name: "Daisy", catalogKind: "item", art: { prompt: "a daisy" } }])}' WHERE id = '${tid}'`);
  d1(state, [
    `UPDATE players SET x = 0, y = 0, z = 0 WHERE game_id = '${gid}' AND display_name = 'Ana'`, `UPDATE players SET x = -3, y = -3, z = 0 WHERE game_id = '${gid}' AND display_name = 'Bo'`,
    `INSERT INTO structures (game_id, entry_id, x, y, z, w, h, placed_day) VALUES ('${gid}', 'S1', 1, 1, 0, 2, 2, 1)`,
    `INSERT INTO creatures (game_id, entry_id, x, y, z, hearts, rests_night, appeared_day) VALUES ('${gid}', 'C2', -2, 2, 0, 3, NULL, 1)`,
    `INSERT INTO creatures (game_id, entry_id, x, y, z, hearts, rests_night, appeared_day) VALUES ('${gid}', 'C3', -2, -1, 0, 3, ${day}, 1)`,
    `INSERT INTO player_items (game_id, player_id, entry_id, count) SELECT '${gid}', id, 'I1', 1 FROM players WHERE game_id = '${gid}' AND display_name = 'Ana'`,
  ].join("; "));
  const cookie = [...ana.jar].find(([k]) => k === "s|/housed")[1];
  const r = await promisify(execFile)(PYTHON, [ROOT + "/tests/browser-cut-views.py", srv.base, shots || "-", cookie, w1, keyOf("C2"), keyOf("C3"), keyOf("S1"), keyOf("I1"), ha, hb], { timeout: 280000, maxBuffer: 1 << 24 }).catch((e) => ({ stdout: (e.stdout || "") + (e.stderr || "").slice(-1500), failed: true }));
  process.stdout.write(r.stdout); if (r.failed) failed = true;
} catch (e) {
  failed = true; console.log("  FAIL  harness error:", e?.stack || e);
  if (srv) console.log(srv.log().slice(-2500));
} finally {
  await srv?.stop(); await stub?.stop();
}
process.exit(failed ? 1 : 0);
