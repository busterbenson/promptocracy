// No request storm, on every page of the board, in real Chromium (tests/browser-quiet.py): each tab (Summary, Rulebook, Workshop, Notes, History, Your Stuff) is left idle
// and no path may be asked for more than a poller would (tests/browser_launch.py `quiet`), signed in and as a visitor, at 390 and 1280; on History an issue is opened too
// (PR #239's loop: a redraw re-fired `toggle`, which fetched and redrew again). A real `wrangler dev` on a throwaway LOCAL D1. Run: node tests/quiet-browser.mjs
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { readFileSync, rmSync } from "node:fs";
import { ROOT, createGame, d1, freePort, join, migrate, newState, startPlaying, startRulesStub, startServer, PYTHON } from "./lib.mjs";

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
  const pid = (n) => d1(state, `SELECT id FROM players WHERE game_id = '${gid}' AND display_name = '${n}'`)[0].id;
  d1(state, `UPDATE games SET day = 5 WHERE id = '${gid}'; INSERT OR IGNORE INTO days (game_id, n, starts_at, ends_at, status) VALUES ('${gid}', 5, '2000-01-01T00:00:00.000Z', '2099-01-01T00:00:00.000Z', 'open')`);
  d1(state, `INSERT INTO eras (game_id, n, started_day, name) VALUES ('${gid}', 1, 1, 'The Long Dusk')`);
  d1(state, `INSERT INTO tickets (id, game_id, number, player_id, title, brief, state, price, created_at, updated_at) VALUES ('t1', '${gid}', 1, '${pid("Bo")}', 'A bog frog', 'A brief.', 'Building', 6, '2026-11-20T00:00:00.000Z', '2026-11-20T00:00:00.000Z')`);
  const prop = (n, who, status, ballot, title, yes, no) =>
    d1(state, `INSERT INTO proposals (id, game_id, number, player_id, day_proposed, day_ballot, kind, scope, target, draft_head, drafted_by, base_sha, mark, status, created_at, confirmed_at, title, yes, no, absent, why)
      VALUES ('q${n}', '${gid}', ${n}, '${pid(who)}', ${ballot - 1}, ${ballot}, 'amend', 'rule', '402', 'Head', 'code', 's', 'majority', '${status}', '2026-11-1${n}T00:00:00.000Z', 'x', '${title}', ${yes}, ${no}, 0, '2 of 2 voted.')`);
  prop(1, "Ada", "enacted", 2, "Eras end sooner", 2, 0); prop(2, "Bo", "failed", 3, "Longer eras", 0, 2);
  const issue = (day, text, comment) => {
    const q = (x) => x.replace(/'/g, "''");
    d1(state, `INSERT INTO notes (game_id, author_kind, body, day, at) VALUES ('${gid}', 'gremlin', '${q(text)}', ${day}, '2026-11-2${day}T08:15:00.000Z')`);
    const nid = d1(state, `SELECT id FROM notes WHERE game_id = '${gid}' AND body = '${q(text)}'`)[0].id;
    d1(state, `INSERT INTO newsletters (game_id, day, entry, rule, status, text, attempts, created_at, written_at, note_id) VALUES ('${gid}', ${day}, 'The Daily Gremlin', 208, 'written', '${q(text)}', 1, '2026-11-2${day}T08:00:00.000Z', '2026-11-2${day}T08:15:00.000Z', ${nid})`);
    if (comment) d1(state, `INSERT INTO notes (game_id, parent_id, author_kind, player_id, body, day, at) VALUES ('${gid}', ${nid}, 'player', '${pid("Bo")}', '${q(comment)}', ${day}, '2026-11-2${day}T09:00:00.000Z')`);
  };
  issue(3, "Night two was loud.\n\nSecond paragraph of day three's issue.", "Bo says: loud indeed");
  issue(4, "Night three was a storm and a shrug.\n\nMore of day four's issue.", null);
  issue(5, "Night four had nothing on the ballot.\n\nThe rest of day five's issue.", "Bo says: nice issue");
  d1(state, `INSERT INTO notes (game_id, author_kind, player_id, body, day, at) VALUES ('${gid}', 'player', '${pid("Bo")}', 'A note from Bo', 5, '2026-11-25T10:00:00.000Z')`);
  const cookie = [...ada.jar].find(([k]) => k === "s|/shop")[1];
  const r = await promisify(execFile)(PYTHON, [ROOT + "/tests/browser-quiet.py", srv.base, cookie], { timeout: 280000, maxBuffer: 1 << 24 });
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
