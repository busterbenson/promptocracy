// A structure's action buttons in real Chromium (tests/browser-structure-action.py; capability structure-action): the Treasure Chest's card has an "Open the Treasure Chest" button with its rule pill and a disabled
// "Shake the Treasure Chest" with its reason, a click on Open acts without moving (History, the chest leaves the board), and a signed-out visitor sees neither; at 1280 and 390, light and dark. A real `wrangler dev` on a
// throwaway LOCAL D1; the game is the fixture `chested` (its rule 709 is a test fixture). Set STRUCTURE_ACTION_SHOTS=<dir> to keep the screenshots. Run: node tests/structure-action-browser.mjs
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdirSync, readFileSync } from "node:fs";
import { ROOT, createGame, d1, migrate, newState, startRulesStub, startServer, freePort, join, PYTHON } from "./lib.mjs";

const shots = process.env.STRUCTURE_ACTION_SHOTS || "";
if (shots) mkdirSync(shots, { recursive: true });
const state = newState();
let srv = null, stub = null, failed = false;
try {
  migrate(state);
  stub = await startRulesStub(await freePort(), { "/busterbenson/chested/main/RULES.md": readFileSync(ROOT + "/tests/fixtures/games/chested/RULES.md", "utf8") });
  const g = await createGame(state, { slug: "chested", name: "Chested", repo: "busterbenson/chested", rulesBase: stub.base });
  srv = await startServer(state, await freePort(), ["DEV_MODE=1", `RULES_BASE_URL=${stub.base}`]);
  const ana = await join(srv.base, "chested", g.code, { email: "ana@example.com", name: "Ana", color: "teal" });
  await join(srv.base, "chested", g.code, { email: "bo@example.com", name: "Bo", color: "cobalt" });
  await join(srv.base, "chested", g.code, { email: "cy@example.com", name: "Cy", color: "jade" });
  const gid = d1(state, "SELECT id FROM games WHERE slug = 'chested'")[0].id;
  const far = new Date(Date.now() + 8 * 3600e3).toISOString();
  const at = (n, x, y) => `UPDATE players SET x = ${x}, y = ${y}, z = 0 WHERE game_id = '${gid}' AND display_name = '${n}'`;
  d1(state, [
    `UPDATE games SET status = 'playing', day = 3, phase = 'open' WHERE id = '${gid}'`,
    `INSERT INTO days (game_id, n, starts_at, ends_at, status, electorate) VALUES ('${gid}', 3, '2000-01-01T00:00:00.000Z', '${far}', 'open', 3)`,
    at("Ana", 0, 0), at("Bo", 5, 5), at("Cy", 6, 6),
  ].join("; "));
  const reset = () => d1(state, [
    `DELETE FROM events WHERE game_id = '${gid}' AND kind = 'structure_acted'`, `DELETE FROM structures WHERE game_id = '${gid}'`, `DELETE FROM player_items WHERE game_id = '${gid}'`,
    `INSERT INTO structures (game_id, entry_id, x, y, z, w, h, placed_day) VALUES ('${gid}', 'S1', 1, 0, 0, 1, 1, 1)`,
  ].join("; "));
  const cookie = [...ana.jar].find(([k]) => k === "s|/chested")[1];
  for (const [w, scheme] of [["1280", "light"], ["1280", "dark"], ["390", "light"], ["390", "dark"]]) {
    reset();
    const r = await promisify(execFile)(PYTHON, [ROOT + "/tests/browser-structure-action.py", srv.base, shots || "-", cookie, w, scheme], { timeout: 280000, maxBuffer: 1 << 24 }).catch((e) => ({ stdout: (e.stdout || "") + (e.stderr || "").slice(-1500), failed: true }));
    process.stdout.write(r.stdout); if (r.failed) failed = true;
  }
} catch (e) {
  failed = true; console.log("  FAIL  harness error:", e?.stack || e);
  if (srv) console.log(srv.log().slice(-2500));
} finally {
  await srv?.stop(); await stub?.stop();
}
process.exit(failed ? 1 : 0);
