// Each rule's History in real Chromium (tests/browser-rule-history.py): the game "bundled" (tests/fixtures/games/bundled, whose rules-history.json is the generated
// file the build bundles) is on day 5. Rule 201 changed twice (P1 on day 2, Chalant's own edit on day 4), 202 was added today by W4, 101 never changed. The rulebook says
// so on its cards ("changed yesterday", "added today", "unchanged since Day 0"), and a rule's HISTORY lists its changes newest first with the before and after of each
// clause; at 390 and 1280, light and dark. A real `wrangler dev` on a throwaway LOCAL D1. Set RULE_HISTORY_SHOTS=<dir> to keep the screenshots.
// Run: node tests/rule-history-browser.mjs
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdirSync, readFileSync, rmSync } from "node:fs";
import { ROOT, createGame, d1, freePort, join, migrate, newState, startPlaying, startRulesStub, startServer, PYTHON } from "./lib.mjs";

const shots = process.env.RULE_HISTORY_SHOTS || "";
if (shots) mkdirSync(shots, { recursive: true });
const state = newState();
let srv = null, stub = null, failed = false;
try {
  migrate(state);
  stub = await startRulesStub(await freePort(), { "/busterbenson/bundled/main/RULES.md": readFileSync(ROOT + "/tests/fixtures/games/bundled/RULES.md", "utf8") });
  const g = await createGame(state, { slug: "bundled", name: "Bundled", repo: "busterbenson/bundled", rulesBase: stub.base });
  srv = await startServer(state, await freePort(), ["DEV_MODE=1", `RULES_BASE_URL=${stub.base}`]);
  const ada = await join(srv.base, "bundled", g.code, { email: "ada@example.com", name: "Ada", color: "teal" });
  await join(srv.base, "bundled", g.code, { email: "bo@example.com", name: "Bo", color: "vermilion" });
  startPlaying(state, "bundled");
  const gid = d1(state, "SELECT id FROM games WHERE slug = 'bundled'")[0].id;
  d1(state, `UPDATE games SET day = 5 WHERE id = '${gid}'; INSERT OR IGNORE INTO days (game_id, n, starts_at, ends_at, status) VALUES ('${gid}', 5, '2000-01-01T00:00:00.000Z', '2099-01-01T00:00:00.000Z', 'open')`);
  const cookie = [...ada.jar].find(([k]) => k === "s|/bundled")[1];
  const r = await promisify(execFile)(PYTHON, [ROOT + "/tests/browser-rule-history.py", srv.base, shots || "-", cookie], { timeout: 280000, maxBuffer: 1 << 24 });
  process.stdout.write(r.stdout);
} catch (e) {
  failed = true;
  if (e.stdout) process.stdout.write(e.stdout);
  console.log("  FAIL  " + (e.stderr || e.message));
} finally {
  await srv?.stop(); await stub?.stop();
  try { if (state.includes("promptocracy-test-")) rmSync(state, { recursive: true, force: true }); } catch {}
}
process.exit(failed ? 1 : 0);
