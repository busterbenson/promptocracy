// The Spellbook's card controls in real Chromium (tests/browser-spellbook.py): the item card's first finder, "Name it", and writing a spell, at 390 and 1280, light and dark. A real `wrangler dev` on a throwaway LOCAL D1;
// the game is the fixture `spellbound`. Set SPELL_SHOTS=<dir> to keep the screenshots. Run: node tests/spellbook-browser.mjs
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdirSync, readFileSync } from "node:fs";
import { ROOT, createGame, d1, migrate, newState, startRulesStub, startServer, freePort, join, PYTHON } from "./lib.mjs";

const shots = process.env.SPELL_SHOTS || "";
if (shots) mkdirSync(shots, { recursive: true });
const state = newState();
let srv = null, stub = null, failed = false;
try {
  migrate(state);
  stub = await startRulesStub(await freePort(), { "/busterbenson/spellbound/main/RULES.md": readFileSync(ROOT + "/tests/fixtures/games/spellbound/RULES.md", "utf8") });
  const g = await createGame(state, { slug: "spellbound", name: "Spellbound", repo: "busterbenson/spellbound", rulesBase: stub.base });
  srv = await startServer(state, await freePort(), ["DEV_MODE=1", `RULES_BASE_URL=${stub.base}`]);
  const ana = await join(srv.base, "spellbound", g.code, { email: "ana@example.com", name: "Ana", color: "teal" });
  const bo = await join(srv.base, "spellbound", g.code, { email: "bo@example.com", name: "Bo", color: "cobalt" });
  await join(srv.base, "spellbound", g.code, { email: "cy@example.com", name: "Cy", color: "jade" });
  const gid = d1(state, "SELECT id FROM games WHERE slug = 'spellbound'")[0].id;
  const far = new Date(Date.now() + 8 * 3600e3).toISOString();
  d1(state, [
    `UPDATE games SET status = 'playing', day = 3, phase = 'open' WHERE id = '${gid}'`,
    `INSERT INTO days (game_id, n, starts_at, ends_at, status, electorate) VALUES ('${gid}', 3, '2000-01-01T00:00:00.000Z', '${far}', 'open', 3)`,
  ].join("; "));
  const pidOf = (n) => d1(state, `SELECT id FROM players WHERE game_id = '${gid}' AND display_name = '${n}'`)[0].id;
  // Ana was given the book first, so she is its first finder and holds it (the same rows a night's grant writes).
  const reset = () => d1(state, [
    `DELETE FROM item_spells WHERE game_id = '${gid}'`, `DELETE FROM item_names WHERE game_id = '${gid}'`, `DELETE FROM item_moves WHERE game_id = '${gid}'`, `DELETE FROM player_items WHERE game_id = '${gid}'`,
    `INSERT INTO item_moves (game_id, kind, player_id, entry_id, rule, day, grant_id, created_at) VALUES ('${gid}', 'grant', '${pidOf("Ana")}', 'I2', 713, 2, 'rule:spellbook', '2026-01-01T00:00:00Z')`,
    `INSERT INTO player_items (game_id, player_id, entry_id, count) VALUES ('${gid}', '${pidOf("Ana")}', 'I2', 1)`,
  ].join("; "));
  const cookie = (c) => [...c.jar].find(([k]) => k === "s|/spellbound")[1];
  for (const [w, scheme] of [["1280", "light"], ["1280", "dark"], ["390", "light"], ["390", "dark"]]) {
    reset();
    const r = await promisify(execFile)(PYTHON, [ROOT + "/tests/browser-spellbook.py", srv.base, shots || "-", cookie(ana), cookie(bo), w, scheme], { timeout: 280000, maxBuffer: 1 << 24 }).catch((e) => ({ stdout: (e.stdout || "") + (e.stderr || "").slice(-1500), failed: true }));
    process.stdout.write(r.stdout); if (r.failed) failed = true;
  }
} catch (e) {
  failed = true; console.log("  FAIL  harness error:", e?.stack || e);
  if (srv) console.log(srv.log().slice(-2500));
} finally {
  await srv?.stop(); await stub?.stop();
}
process.exit(failed ? 1 : 0);
