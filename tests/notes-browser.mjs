// The Notes page in real Chromium (tests/browser-notes.py): the Notes tab, its count, posting a note, commenting under one (indented), the locked form, a visitor who reads and has no form, no sideways
// scroll at 390 and 1280, no text but labels, pills, bodies and times, and a game with no postNote rule that has no Notes tab. A real `wrangler dev` on a throwaway LOCAL D1.
// Game "shop" has no fixture folder, so it plays the starter rules (templates/RULES.md and templates/rules/805.ts: notes on); game "mover" is the fixture without rule 805.
// A post that names Gremlin (rule 805.2): the "Gremlin is looking at it…" line and his comment's landing, and the real path through a stub of the model (tests/gremlin-stub.mjs).
// Set NOTES_SHOTS=<dir> to keep the screenshots. Run: node tests/notes-browser.mjs
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdirSync, readFileSync, rmSync } from "node:fs";
import { createStub } from "./gremlin-stub.mjs";
import { ROOT, createGame, d1, freePort, join, migrate, newState, startPlaying, startRulesStub, startServer, PYTHON } from "./lib.mjs";

const shots = process.env.NOTES_SHOTS || "";
if (shots) mkdirSync(shots, { recursive: true });
const state = newState();
let srv = null, stub = null, failed = false;
const { stubModel } = createStub();
const MODEL_PORT = await freePort();
await new Promise((r) => stubModel.listen(MODEL_PORT, "127.0.0.1", r));
try {
  migrate(state);
  stub = await startRulesStub(await freePort(), {
    "/busterbenson/shop/main/RULES.md": readFileSync(ROOT + "/templates/RULES.md", "utf8"),
    "/busterbenson/deep/main/RULES.md": readFileSync(ROOT + "/templates/RULES.md", "utf8"),
    "/busterbenson/empty/main/RULES.md": readFileSync(ROOT + "/templates/RULES.md", "utf8"),
    "/busterbenson/mover/main/RULES.md": readFileSync(ROOT + "/tests/fixtures/games/mover/RULES.md", "utf8"),
  });
  const g = await createGame(state, { slug: "shop", name: "The Shop", repo: "busterbenson/shop", rulesBase: stub.base });
  const gd = await createGame(state, { slug: "deep", name: "The Deep", repo: "busterbenson/deep", rulesBase: stub.base });
  const ge = await createGame(state, { slug: "empty", name: "The Empty Shop", repo: "busterbenson/empty", rulesBase: stub.base });
  const gm = await createGame(state, { slug: "mover", name: "Mover", repo: "busterbenson/mover", rulesBase: stub.base });
  srv = await startServer(state, await freePort(), ["DEV_MODE=1", `RULES_BASE_URL=${stub.base}`, "MODEL_API_KEY=stub-key-not-real", `MODEL_BASE_URL=http://127.0.0.1:${MODEL_PORT}`]);
  const ada = await join(srv.base, "shop", g.code, { email: "ada@example.com", name: "Ada", color: "teal" });
  await join(srv.base, "shop", g.code, { email: "bo@example.com", name: "Bo", color: "vermilion" });
  const eve = await join(srv.base, "deep", gd.code, { email: "eve@example.com", name: "Eve", color: "jade" });
  const zed = await join(srv.base, "empty", ge.code, { email: "zed@example.com", name: "Zed", color: "jade" });
  await join(srv.base, "mover", gm.code, { email: "mo@example.com", name: "Mo", color: "jade" });
  startPlaying(state, "shop"); startPlaying(state, "mover"); startPlaying(state, "deep"); startPlaying(state, "empty");
  // "deep": 35 notes, so the oldest ("Deep note 01") is past the first page of 30 and shows only after Earlier notes.
  const did = d1(state, "SELECT id FROM games WHERE slug = 'deep'")[0].id;
  for (let i = 1; i <= 35; i++) d1(state, `INSERT INTO notes (game_id, author_kind, player_id, body, day, at) VALUES ('${did}', 'chalant', NULL, 'Deep note ${String(i).padStart(2, "0")}', 1, '2026-03-08T${String(Math.floor(i / 6) + 1).padStart(2, "0")}:${String((i % 6) * 10).padStart(2, "0")}:00.000Z')`);
  const gid = d1(state, "SELECT id FROM games WHERE slug = 'shop'")[0].id;
  const pid = (n) => d1(state, `SELECT id FROM players WHERE game_id = '${gid}' AND display_name = '${n}'`)[0].id;
  // Three notes (the oldest first): Gremlin's, Bo's with a comment from Chalant under it, Chalant's.
  d1(state, `INSERT INTO notes (game_id, author_kind, player_id, body, day, at) VALUES ('${gid}', 'gremlin', NULL, 'Grumble. Nobody read rule 402.1.', 1, '2026-03-08T08:00:00.000Z')`);
  d1(state, `INSERT INTO notes (game_id, author_kind, player_id, body, day, at) VALUES ('${gid}', 'player', '${pid("Bo")}', 'Bo here: a very long unbroken word ${"supercalifragilistic".repeat(8)} that must wrap.', 1, '2026-03-08T09:00:00.000Z')`);
  const bo = d1(state, `SELECT id FROM notes WHERE game_id = '${gid}' AND author_kind = 'player'`)[0].id;
  d1(state, `INSERT INTO notes (game_id, parent_id, author_kind, player_id, body, day, at) VALUES ('${gid}', ${bo}, 'chalant', NULL, 'Chalant answers under Bo.', 1, '2026-03-08T10:00:00.000Z')`);
  d1(state, `INSERT INTO notes (game_id, author_kind, player_id, body, day, at) VALUES ('${gid}', 'chalant', NULL, 'The night went quietly.', 1, '2026-03-08T11:00:00.000Z')`);
  const cookie = [...ada.jar].find(([k]) => k === "s|/shop")[1];
  const r = await promisify(execFile)(PYTHON, [ROOT + "/tests/browser-notes.py", srv.base, shots || "-", cookie, [...eve.jar].find(([k]) => k === "s|/deep")[1], state, process.execPath, [...zed.jar].find(([k]) => k === "s|/empty")[1]], { timeout: 280000, maxBuffer: 1 << 24 });
  process.stdout.write(r.stdout);
} catch (e) {
  failed = true;
  if (e.stdout) process.stdout.write(e.stdout);
  console.log("  FAIL  " + (e.stderr || e.message));
} finally {
  await srv?.stop(); await stub?.stop(); stubModel.close();
  try { if (state.includes("promptocracy-test-")) rmSync(state, { recursive: true, force: true }); } catch {}
}
process.exit(failed ? 1 : 0);
