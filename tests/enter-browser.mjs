// "Enter the House" / "Step onto the Flower" on a structure's card (public/board.html, public/js/inside.js stepOnto) in real Chromium (tests/browser-enter.py): the tap on a reachable structure
// tile opens its card with the move ready, one more tap moves; out of reach is disabled with "Too far"; after the day's move it is disabled with "Already moved"; a visitor sees no move.
// At 1280 and 390, light and dark. A real `wrangler dev` on a throwaway LOCAL D1; the game is the fixture `housed` (a 2x2 House at 1,1, a Flower at -1,2 and one at -3,-3; Ana at 0,1, Bo at -2,1).
// Each of the four runs starts from the same state (the day's moves cleared). Set ENTER_SHOTS=<dir> to keep the screenshots.
// Run: node tests/enter-browser.mjs
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdirSync, readFileSync } from "node:fs";
import { ROOT, createGame, d1, join, migrate, newState, r2Put, startPlaying, startRulesStub, startServer, freePort, PYTHON } from "./lib.mjs";
import { stubPng } from "../src/lib/art.js";

const shots = process.env.ENTER_SHOTS || "";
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
  const bo = await join(srv.base, "housed", g.code, { email: "bo@example.com", name: "Bo", color: "cobalt" });
  startPlaying(state, "housed");
  const gid = d1(state, "SELECT id FROM games WHERE slug = 'housed'")[0].id;
  d1(state, [
    `INSERT INTO structures (game_id, entry_id, x, y, z, w, h, placed_day) VALUES ('${gid}', 'S1', 1, 1, 0, 2, 2, 1)`,
    `INSERT INTO structures (game_id, entry_id, x, y, z, w, h, placed_day) VALUES ('${gid}', 'S2', -1, 2, 0, 1, 1, 1)`,
    `INSERT INTO structures (game_id, entry_id, x, y, z, w, h, placed_day) VALUES ('${gid}', 'S2', -3, -3, 0, 1, 1, 1)`,
  ].join("; "));
  const reset = () => d1(state, [
    `DELETE FROM day_turns WHERE game_id = '${gid}'`, `DELETE FROM tile_departures WHERE game_id = '${gid}'`,
    `UPDATE players SET x = 0, y = 1, z = 0 WHERE game_id = '${gid}' AND display_name = 'Ana'`, `UPDATE players SET x = -2, y = 1, z = 0 WHERE game_id = '${gid}' AND display_name = 'Bo'`,
  ].join("; "));
  const cookie = (p) => [...p.jar].find(([k]) => k === "s|/housed")[1];
  for (const [w, h, scheme] of [[1280, 900, "light"], [1280, 900, "dark"], [390, 844, "light"], [390, 844, "dark"]]) {
    reset();
    const r = await promisify(execFile)(PYTHON, [ROOT + "/tests/browser-enter.py", srv.base, shots || "-", cookie(ana), cookie(bo), String(w), String(h), scheme], { timeout: 200000, maxBuffer: 1 << 24 }).catch((e) => ({ stdout: (e.stdout || "") + (e.stderr || "").slice(-1500), failed: true }));
    process.stdout.write(r.stdout); if (r.failed) failed = true;
  }
} catch (e) {
  failed = true; console.log("  FAIL  harness error:", e?.stack || e);
  if (srv) console.log(srv.log().slice(-2500));
} finally {
  await srv?.stop(); await stub?.stop();
}
process.exit(failed ? 1 : 0);
