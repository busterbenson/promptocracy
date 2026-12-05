// The newsletter on the Summary, under the Era bar, in real Chromium (tests/browser-newsletter.py): an issue written for today shows first, at 390 and 1280, light and dark, for a player and a visitor; with no issue the slot is
// empty. A real `wrangler dev` on a throwaway LOCAL D1. Set NEWSLETTER_SHOTS=<dir> to keep the screenshots. Run: node tests/newsletter-browser.mjs
import { spawn } from "node:child_process";
import { mkdirSync, readFileSync, rmSync } from "node:fs";
import { ROOT, createGame, d1, freePort, join, migrate, newState, startPlaying, startRulesStub, startServer, PYTHON } from "./lib.mjs";

const shots = process.env.NEWSLETTER_SHOTS || "";
if (shots) mkdirSync(shots, { recursive: true });
const state = newState();
let srv = null, stub = null, failed = false;
try {
  migrate(state);
  stub = await startRulesStub(await freePort(), { "/busterbenson/shop/main/RULES.md": readFileSync(ROOT + "/templates/RULES.md", "utf8") });
  const g = await createGame(state, { slug: "shop", name: "The Shop", repo: "busterbenson/shop", rulesBase: stub.base });
  srv = await startServer(state, await freePort(), ["DEV_MODE=1", `RULES_BASE_URL=${stub.base}`]);
  const ada = await join(srv.base, "shop", g.code, { email: "ada@example.com", name: "Ada", color: "teal" });
  await join(srv.base, "shop", g.code, { email: "bo@example.com", name: "Bo", color: "vermilion" });
  startPlaying(state, "shop");
  const gid = d1(state, "SELECT id FROM games WHERE slug = 'shop'")[0].id;
  d1(state, `UPDATE games SET day = 5 WHERE id = '${gid}'; INSERT OR IGNORE INTO days (game_id, n, starts_at, ends_at, status) VALUES ('${gid}', 5, '2000-01-01T00:00:00.000Z', '2099-01-01T00:00:00.000Z', 'open')`);
  d1(state, `INSERT INTO eras (game_id, n, started_day, name) VALUES ('${gid}', 1, 1, 'The Long Dusk')`);   // the Era bar is the header the issue sits under
  const text = "Three items on the ballot last night, and the tally was tidy enough to make a gremlin suspicious. P11 passed 3 to 1, P12 failed 1 to 3, and one player did not vote and is presumably still staring at the ceiling. <b>Not bold.</b>\n\nThen the night shift. The Blob moved to 3N 2E, still looking smug. Bo is down to 2 hearts and has opinions about it: " + "Aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" + ".\n\nTomorrow: the frog, if the workshop has any sense. It never does.";
  d1(state, `INSERT INTO newsletters (game_id, day, entry, rule, status, text, attempts, created_at, written_at) VALUES ('${gid}', 5, 'The Daily Gremlin', 208, 'written', '${text.replace(/'/g, "''")}', 0, '2026-03-09T07:00:00.000Z', '2026-03-09T07:00:09.000Z')`);
  d1(state, `INSERT INTO newsletters (game_id, day, entry, rule, status, text, attempts, created_at, written_at) VALUES ('${gid}', 4, 'The Daily Gremlin', 208, 'written', 'YESTERDAY-ISSUE', 0, '2026-03-08T07:00:00.000Z', '2026-03-08T07:00:09.000Z')`);
  const cookie = [...ada.jar].find(([k]) => k === "s|/shop")[1];
  // runs the python check; `onLine(line)` sees each line it prints as it prints it (the "late" check says OPEN when its page is waiting for the issue)
  const run = (mode, onLine = () => {}) => new Promise((resolve, reject) => {
    const child = spawn(PYTHON, [ROOT + "/tests/browser-newsletter.py", srv.base, shots || "-", cookie, mode], { stdio: ["ignore", "pipe", "pipe"] });
    let out = "", err = "", seen = 0;
    const timer = setTimeout(() => { child.kill(); reject(new Error("browser check timed out")); }, 280000);
    child.stdout.on("data", (d) => { out += d; process.stdout.write(d); const lines = out.split("\n"); for (; seen < lines.length - 1; seen++) onLine(lines[seen]); });
    child.stderr.on("data", (d) => (err += d));
    child.on("close", (code) => { clearTimeout(timer); code === 0 ? resolve() : reject(new Error(err || `browser check exited ${code}`)); });
  });
  await run("issue");
  // the issue's note (migration 0040: an issue is a Gremlin note) with a comment by Bo under it, as the Worker's tick leaves it
  const body = text.replace(/'/g, "''");
  d1(state, `INSERT INTO notes (game_id, author_kind, body, day, at) VALUES ('${gid}', 'gremlin', '${body}', 5, '2026-03-09T07:00:09.000Z')`);
  const nid = d1(state, `SELECT id FROM notes WHERE game_id = '${gid}' AND author_kind = 'gremlin'`)[0].id;
  d1(state, `UPDATE newsletters SET note_id = ${nid} WHERE game_id = '${gid}' AND day = 5`);
  d1(state, `INSERT INTO notes (game_id, parent_id, author_kind, player_id, body, day, at) VALUES ('${gid}', ${nid}, 'player', (SELECT id FROM players WHERE game_id = '${gid}' AND display_name = 'Bo'), 'Bo says: nice issue', 5, '2026-03-09T08:00:00.000Z')`);
  await run("comments");
  d1(state, `DELETE FROM notes WHERE game_id = '${gid}' AND parent_id IS NOT NULL; UPDATE newsletters SET note_id = NULL WHERE game_id = '${gid}'; DELETE FROM notes WHERE game_id = '${gid}'`);
  d1(state, `UPDATE newsletters SET status = 'owed', text = NULL WHERE game_id = '${gid}' AND day = 5`);   // owed when the page opens, written a moment later
  await run("late", (line) => { if (line === "OPEN") setTimeout(() => d1(state, `UPDATE newsletters SET status = 'written', text = '${text.replace(/'/g, "''")}' WHERE game_id = '${gid}' AND day = 5`), 1500); });
  d1(state, `DELETE FROM newsletters WHERE game_id = '${gid}' AND day = 5`);   // today has no issue; yesterday's is kept but never shown
  await run("none");
} catch (e) {
  failed = true;
  if (e.stdout) process.stdout.write(e.stdout);
  console.log("  FAIL  " + (e.stderr || e.message));
} finally {
  await srv?.stop(); await stub?.stop();
  try { if (state.includes("promptocracy-test-")) rmSync(state, { recursive: true, force: true }); } catch {}
}
process.exit(failed ? 1 : 0);
