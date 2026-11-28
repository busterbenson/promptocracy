// A creature's Holds and Give rows in real Chromium (tests/browser-creature-items.py): the Holds row on a creature that holds a Flower, the Give row with its rule pill, a Give disabled with its reason (not next to
// it, no Flower left), a hostile creature that eats it and loses a heart, and no helper text; at 1280 and 390, light and dark. A real `wrangler dev` on a throwaway LOCAL D1; the game is the fixture `hunted`
// (its rule 707 is a test fixture). Set CREATURE_SHOTS=<dir> to keep the screenshots. Run: node tests/creature-items-browser.mjs
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdirSync, readFileSync } from "node:fs";
import { ROOT, createGame, d1, migrate, newState, startRulesStub, startServer, freePort, join, PYTHON } from "./lib.mjs";

const shots = process.env.CREATURE_SHOTS || "";
if (shots) mkdirSync(shots, { recursive: true });
const state = newState();
let srv = null, stub = null, failed = false;
try {
  migrate(state);
  stub = await startRulesStub(await freePort(), { "/busterbenson/hunted/main/RULES.md": readFileSync(ROOT + "/tests/fixtures/games/hunted/RULES.md", "utf8") });
  const g = await createGame(state, { slug: "hunted", name: "Hunted", repo: "busterbenson/hunted", rulesBase: stub.base });
  srv = await startServer(state, await freePort(), ["DEV_MODE=1", `RULES_BASE_URL=${stub.base}`]);
  const ana = await join(srv.base, "hunted", g.code, { email: "ana@example.com", name: "Ana", color: "teal" });
  await join(srv.base, "hunted", g.code, { email: "bo@example.com", name: "Bo", color: "cobalt" });
  const gid = d1(state, "SELECT id FROM games WHERE slug = 'hunted'")[0].id;
  const far = new Date(Date.now() + 8 * 3600e3).toISOString();
  const at = (n, x, y) => `UPDATE players SET x = ${x}, y = ${y}, z = 0 WHERE game_id = '${gid}' AND display_name = '${n}'`;
  d1(state, [
    `UPDATE games SET status = 'playing', day = 3, phase = 'open' WHERE id = '${gid}'`,
    `INSERT INTO days (game_id, n, starts_at, ends_at, status, electorate) VALUES ('${gid}', 3, '2000-01-01T00:00:00.000Z', '${far}', 'open', 2)`,
    at("Ana", 0, 0), at("Bo", 4, 4),
    `INSERT INTO creatures (id, game_id, entry_id, x, y, z, hearts, appeared_day) VALUES (1, '${gid}', 'C2', 1, 0, 0, 2, 1)`,
    `INSERT INTO creatures (id, game_id, entry_id, x, y, z, hearts, appeared_day) VALUES (2, '${gid}', 'C1', -1, 0, 0, 3, 1)`,
    `INSERT INTO creatures (id, game_id, entry_id, x, y, z, hearts, appeared_day) VALUES (3, '${gid}', 'C1', 2, 1, 0, 3, 2)`,
  ].join("; "));
  const reset = () => d1(state, [
    `DELETE FROM creature_item_moves WHERE game_id = '${gid}'`, `DELETE FROM creature_items WHERE game_id = '${gid}'`, `DELETE FROM item_moves WHERE game_id = '${gid}'`, `DELETE FROM player_items WHERE game_id = '${gid}'`,
    `DELETE FROM events WHERE game_id = '${gid}' AND kind LIKE 'creature_%'`, `UPDATE creatures SET hearts = 3 WHERE game_id = '${gid}' AND id IN (2, 3)`,
    `INSERT INTO player_items (game_id, player_id, entry_id, count) SELECT '${gid}', id, 'I1', 2 FROM players WHERE game_id = '${gid}' AND display_name = 'Ana'`,
    `INSERT INTO creature_items (game_id, creature_id, entry_id, count) VALUES ('${gid}', 1, 'I1', 1)`,
  ].join("; "));
  const cookie = [...ana.jar].find(([k]) => k === "s|/hunted")[1];
  for (const [w, scheme] of [["1280", "light"], ["1280", "dark"], ["390", "light"], ["390", "dark"]]) {
    reset();
    const r = await promisify(execFile)(PYTHON, [ROOT + "/tests/browser-creature-items.py", srv.base, shots || "-", cookie, w, scheme], { timeout: 280000, maxBuffer: 1 << 24 }).catch((e) => ({ stdout: (e.stdout || "") + (e.stderr || "").slice(-1500), failed: true }));
    process.stdout.write(r.stdout); if (r.failed) failed = true;
  }
} catch (e) {
  failed = true; console.log("  FAIL  harness error:", e?.stack || e);
  if (srv) console.log(srv.log().slice(-2500));
} finally {
  await srv?.stop(); await stub?.stop();
}
process.exit(failed ? 1 : 0);
