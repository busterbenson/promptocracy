// An item drawn on a player's avatar in real Chromium (tests/browser-avatar-marks.py): the badge on the piece and on the card, at 1280 and 390, light and dark. A real `wrangler dev` on a throwaway LOCAL D1; the game
// is the fixture `visited` (its rule 711 is a test fixture). Set MARKS_SHOTS=<dir> to keep the screenshots. Run: node tests/avatar-marks-browser.mjs
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdirSync, readFileSync } from "node:fs";
import { ROOT, createGame, d1, migrate, newState, r2Put, startPlaying, startRulesStub, startServer, freePort, join, PYTHON } from "./lib.mjs";
import { stubPng } from "../src/lib/art.js";

const shots = process.env.MARKS_SHOTS || "";
if (shots) mkdirSync(shots, { recursive: true });
const state = newState();
let srv = null, stub = null, failed = false;
try {
  migrate(state);
  r2Put(state, "art/e02578618ba92f4d8df0abdaf43bee952088a4dd0ebe59a453fafcaa0544f565", stubPng(3));
  stub = await startRulesStub(await freePort(), { "/busterbenson/visited/main/RULES.md": readFileSync(ROOT + "/tests/fixtures/games/visited/RULES.md", "utf8") });
  const g = await createGame(state, { slug: "visited", name: "Visited", repo: "busterbenson/visited", rulesBase: stub.base });
  srv = await startServer(state, await freePort(), ["DEV_MODE=1", `RULES_BASE_URL=${stub.base}`]);
  const ana = await join(srv.base, "visited", g.code, { email: "ana@example.com", name: "Ana", color: "teal" });
  await join(srv.base, "visited", g.code, { email: "bo@example.com", name: "Bo", color: "cobalt" });
  startPlaying(state, "visited");
  const gid = d1(state, "SELECT id FROM games WHERE slug = 'visited'")[0].id;
  const pid = (n) => d1(state, `SELECT id FROM players WHERE game_id = '${gid}' AND display_name = '${n}'`)[0].id;
  d1(state, [
    `UPDATE players SET x = 0, y = 0, z = 0 WHERE id = '${pid("Ana")}'`, `UPDATE players SET x = 2, y = 2, z = 0 WHERE id = '${pid("Bo")}'`,
    `DELETE FROM player_items WHERE game_id = '${gid}'; INSERT INTO player_items (game_id, player_id, entry_id, count) VALUES ('${gid}', '${pid("Ana")}', 'I1', 2)`,
    `INSERT INTO creatures (game_id, entry_id, x, y, z, hearts, appeared_day) VALUES ('${gid}', 'C2', 1, 0, 0, 2, 1)`,
  ].join("; "));
  const moth = d1(state, "SELECT MAX(id) AS id FROM creatures")[0].id;
  const gave = await ana.post("/visited/api/give-creature", { creature: moth, entry: "I1" });
  if (gave.status !== 200) throw new Error("the give failed: " + gave.text);
  const cookie = [...ana.jar].find(([k]) => k === "s|/visited")[1];
  for (const [w, scheme] of [["1280", "light"], ["1280", "dark"], ["390", "light"], ["390", "dark"]]) {
    const r = await promisify(execFile)(PYTHON, [ROOT + "/tests/browser-avatar-marks.py", srv.base, shots || "-", cookie, w, scheme], { timeout: 280000, maxBuffer: 1 << 24 }).catch((e) => ({ stdout: (e.stdout || "") + (e.stderr || "").slice(-1500), failed: true }));
    process.stdout.write(r.stdout); if (r.failed) failed = true;
  }
} catch (e) {
  failed = true; console.log("  FAIL  harness error:", e?.stack || e);
  if (srv) console.log(srv.log().slice(-2500));
} finally {
  await srv?.stop(); await stub?.stop();
}
process.exit(failed ? 1 : 0);
