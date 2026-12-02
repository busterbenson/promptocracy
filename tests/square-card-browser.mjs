// The card of a square, in real Chromium (tests/browser-square-card.py): a tap opens ONE card for the tile and everything on it, drawn together in its header,
// one tab for each thing, each tab that thing's own card. A tile alone, a tile and a creature, a tile and a player's piece, a House with a piece inside, and a
// Grass square with a creature and a Flower on it (three tabs); at 1280 and 390 (the card fits, no sideways scroll), light and dark. A real `wrangler dev` on a
// throwaway LOCAL D1; the game is the fixture `stacked`. Set SQUARE_SHOTS=<dir> to keep the screenshots.
// Run: node tests/square-card-browser.mjs
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdirSync, readFileSync } from "node:fs";
import { ROOT, createGame, d1, join, migrate, newState, r2Put, startPlaying, startRulesStub, startServer, freePort, PYTHON } from "./lib.mjs";
import { stubPng } from "../src/lib/art.js";

const shots = process.env.SQUARE_SHOTS || "";
if (shots) mkdirSync(shots, { recursive: true });
const state = newState();
let srv = null, stub = null, failed = false;
try {
  migrate(state);
  const cat = JSON.parse(readFileSync(ROOT + "/tests/fixtures/games/stacked/catalog.json", "utf8"));
  for (const [id, seed] of [["C2", 0], ["C3", 1], ["S1", 2], ["T1", 3]]) r2Put(state, `art/${cat.find((e) => e.id === id).art.default}`, stubPng(seed));
  stub = await startRulesStub(await freePort(), { "/busterbenson/stacked/main/RULES.md": readFileSync(ROOT + "/tests/fixtures/games/stacked/RULES.md", "utf8") });
  const g = await createGame(state, { slug: "stacked", name: "Stacked", repo: "busterbenson/stacked", rulesBase: stub.base });
  srv = await startServer(state, await freePort(), ["DEV_MODE=1", `RULES_BASE_URL=${stub.base}`]);
  const ana = await join(srv.base, "stacked", g.code, { email: "ana@example.com", name: "Ana", color: "teal" });
  await join(srv.base, "stacked", g.code, { email: "bo@example.com", name: "Bo", color: "cobalt" });
  startPlaying(state, "stacked");
  const gid = d1(state, "SELECT id FROM games WHERE slug = 'stacked'")[0].id;
  const set = (x, y, e) => `UPDATE tiles SET entry_id = '${e}' WHERE game_id = '${gid}' AND x = ${x} AND y = ${y}`;
  const creature = (x, y) => `INSERT INTO creatures (game_id, entry_id, x, y, z, hearts, rests_night, appeared_day) VALUES ('${gid}', 'C2', ${x}, ${y}, 0, 3, NULL, 1)`;
  d1(state, [
    // Ana (you) on Grass at 0,0; Bo inside the 2x2 House (anchor -3,-3) on a Stinky Square tile
    `UPDATE players SET x = 0, y = 0, z = 0 WHERE game_id = '${gid}' AND display_name = 'Ana'`, `UPDATE players SET x = -3, y = -3, z = 0 WHERE game_id = '${gid}' AND display_name = 'Bo'`,
    `INSERT INTO structures (game_id, entry_id, x, y, z, w, h, placed_day) VALUES ('${gid}', 'S1', -3, -3, 0, 2, 2, 1)`,
    // 1,0: Grass with a Pancake and a Flower on it (three things); -2,2: Grass with a Pancake; 2,2: Grass alone
    `INSERT INTO structures (game_id, entry_id, x, y, z, w, h, placed_day) VALUES ('${gid}', 'S2', 1, 0, 0, 1, 1, 1)`, creature(1, 0), creature(-2, 2),
    // 0,1: Grass with a Flower and nothing else (a creature on it would refuse the step onto it)
    `INSERT INTO structures (game_id, entry_id, x, y, z, w, h, placed_day) VALUES ('${gid}', 'S2', 0, 1, 0, 1, 1, 1)`,
    set(0, 0, "T1"), set(1, 0, "T1"), set(0, 1, "T1"), set(-2, 2, "T1"), set(2, 2, "T1"), set(-3, -3, "T2"),
  ].join("; "));
  const cookie = [...ana.jar].find(([k]) => k === "s|/stacked")[1];
  const r = await promisify(execFile)(PYTHON, [ROOT + "/tests/browser-square-card.py", srv.base, shots || "-", cookie], { timeout: 280000, maxBuffer: 1 << 24 }).catch((e) => ({ stdout: (e.stdout || "") + (e.stderr || "").slice(-1500), failed: true }));
  process.stdout.write(r.stdout); if (r.failed) failed = true;
} catch (e) {
  failed = true; console.log("  FAIL  harness error:", e?.stack || e);
  if (srv) console.log(srv.log().slice(-2500));
} finally {
  await srv?.stop(); await stub?.stop();
}
process.exit(failed ? 1 : 0);
