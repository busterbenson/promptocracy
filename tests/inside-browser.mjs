// Pieces inside a building (public/js/inside.js) in real Chromium (tests/browser-inside.py): Ana and Pancake stand on the 2x2 House's tiles and are not drawn, the House carries a badge,
// its card has an Inside row, a tap on Ana's name or "You" opens it; Bo on a 1x1 structure is still drawn; at 1280 and 390 (no sideways scroll), light and dark. A real `wrangler dev` on a throwaway LOCAL D1;
// the game is the fixture `housed`. Set INSIDE_SHOTS=<dir> to keep the screenshots.
// Run: node tests/inside-browser.mjs
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdirSync, readFileSync } from "node:fs";
import { ROOT, createGame, d1, join, migrate, newState, r2Put, startPlaying, startRulesStub, startServer, freePort, PYTHON } from "./lib.mjs";
import { stubPng } from "../src/lib/art.js";

const shots = process.env.INSIDE_SHOTS || "";
if (shots) mkdirSync(shots, { recursive: true });
const state = newState();
let srv = null, stub = null, failed = false;
try {
  migrate(state);
  const cat = JSON.parse(readFileSync(ROOT + "/tests/fixtures/games/housed/catalog.json", "utf8"));
  for (const [id, seed] of [["C2", 0], ["C3", 1], ["S1", 2]]) r2Put(state, `art/${cat.find((e) => e.id === id).art.default}`, stubPng(seed));
  stub = await startRulesStub(await freePort(), { "/busterbenson/housed/main/RULES.md": readFileSync(ROOT + "/tests/fixtures/games/housed/RULES.md", "utf8") });
  const g = await createGame(state, { slug: "housed", name: "Housed", repo: "busterbenson/housed", rulesBase: stub.base });
  srv = await startServer(state, await freePort(), ["DEV_MODE=1", `RULES_BASE_URL=${stub.base}`]);
  const ana = await join(srv.base, "housed", g.code, { email: "ana@example.com", name: "Ana", color: "teal" });
  await join(srv.base, "housed", g.code, { email: "bo@example.com", name: "Bo", color: "cobalt" });
  startPlaying(state, "housed");
  const gid = d1(state, "SELECT id FROM games WHERE slug = 'housed'")[0].id;
  const day = d1(state, `SELECT day FROM games WHERE id = '${gid}'`)[0].day;
  d1(state, [
    `UPDATE players SET x = 1, y = 1, z = 0 WHERE game_id = '${gid}' AND display_name = 'Ana'`, `UPDATE players SET x = -3, y = -3, z = 0 WHERE game_id = '${gid}' AND display_name = 'Bo'`,
    // the House: anchor 1,1, so its tiles are 1,1 2,1 1,2 2,2. Ana stands on 1,1 and Pancake on 2,2: both inside. A 1x1 structure (a thing on the ground) at -3,-3 under Bo. A second Pancake outside at -2,-1.
    `INSERT INTO structures (game_id, entry_id, x, y, z, w, h, placed_day) VALUES ('${gid}', 'S1', 1, 1, 0, 2, 2, 1)`,
    `INSERT INTO structures (game_id, entry_id, x, y, z, w, h, placed_day) VALUES ('${gid}', 'S1', -3, -3, 0, 1, 1, 1)`,
    `INSERT INTO creatures (game_id, entry_id, x, y, z, hearts, rests_night, appeared_day) VALUES ('${gid}', 'C2', 2, 2, 0, 3, NULL, 1)`,
    `INSERT INTO creatures (game_id, entry_id, x, y, z, hearts, rests_night, appeared_day) VALUES ('${gid}', 'C2', -2, -1, 0, 3, ${day}, 1)`,
  ].join("; "));
  const cookie = [...ana.jar].find(([k]) => k === "s|/housed")[1];
  const r = await promisify(execFile)(PYTHON, [ROOT + "/tests/browser-inside.py", srv.base, shots || "-", cookie], { timeout: 280000, maxBuffer: 1 << 24 }).catch((e) => ({ stdout: (e.stdout || "") + (e.stderr || "").slice(-1500), failed: true }));
  process.stdout.write(r.stdout); if (r.failed) failed = true;
} catch (e) {
  failed = true; console.log("  FAIL  harness error:", e?.stack || e);
  if (srv) console.log(srv.log().slice(-2500));
} finally {
  await srv?.stop(); await stub?.stop();
}
process.exit(failed ? 1 : 0);
