// History's per-day list in real Chromium (tests/browser-history.py): the History tab lists each counted day, newest first, with its
// proposals and commissions (P-pill, W-pill, proposer pill, the sentence), a P-pill opens the rule's card and a W-pill the ticket's; a day
// whose ballot is not counted is not there; at 390 and 1280, light and dark. A real `wrangler dev` on a throwaway LOCAL D1.
// Set HISTORY_SHOTS=<dir> to keep the screenshots. Run: node tests/history-browser.mjs
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdirSync, readFileSync, rmSync } from "node:fs";
import { ROOT, createGame, d1, freePort, join, migrate, newState, startPlaying, startRulesStub, startServer, PYTHON } from "./lib.mjs";

const shots = process.env.HISTORY_SHOTS || "";
if (shots) mkdirSync(shots, { recursive: true });
const state = newState();
let srv = null, stub = null, failed = false;
try {
  migrate(state);
  const rules = readFileSync(ROOT + "/templates/RULES.md", "utf8");
  stub = await startRulesStub(await freePort(), { "/busterbenson/shop/main/RULES.md": rules });
  const g = await createGame(state, { slug: "shop", name: "The Shop", repo: "busterbenson/shop", rulesBase: stub.base });
  srv = await startServer(state, await freePort(), ["DEV_MODE=1", `RULES_BASE_URL=${stub.base}`]);
  const ada = await join(srv.base, "shop", g.code, { email: "ada@example.com", name: "Ada", color: "teal" });
  await join(srv.base, "shop", g.code, { email: "bo@example.com", name: "Bo", color: "vermilion" });
  startPlaying(state, "shop");
  const gid = d1(state, "SELECT id FROM games WHERE slug = 'shop'")[0].id;
  const pid = (n) => d1(state, `SELECT id FROM players WHERE game_id = '${gid}' AND display_name = '${n}'`)[0].id;
  d1(state, `UPDATE games SET day = 5 WHERE id = '${gid}'; INSERT OR IGNORE INTO days (game_id, n, starts_at, ends_at, status) VALUES ('${gid}', 5, '2000-01-01T00:00:00.000Z', '2099-01-01T00:00:00.000Z', 'open')`);
  d1(state, `INSERT INTO tickets (id, game_id, number, player_id, title, brief, state, price, created_at, updated_at) VALUES ('t1', '${gid}', 1, '${pid("Bo")}', 'A bog frog', 'A brief.', 'Building', 6, '2026-11-20T00:00:00.000Z', '2026-11-20T00:00:00.000Z')`);
  let num = 0;
  const prop = (who, status, ballot, o = {}) => {
    const n = ++num;
    d1(state, `INSERT INTO proposals (id, game_id, number, player_id, day_proposed, day_ballot, kind, scope, target, new_num, draft_head, drafted_by, base_sha, mark, status, created_at, confirmed_at, title, yes, no, absent, why, not_applied_reason, ticket_id)
      VALUES ('q${n}', '${gid}', ${n}, '${pid(who)}', ${ballot - 1}, ${ballot}, '${o.kind || "amend"}', 'rule', '${o.target || "402"}', ${o.new_num ? `'${o.new_num}'` : "NULL"}, 'Head', 'code', 's', 'majority', '${status}', '2026-11-1${n}T00:00:00.000Z', 'x', ${o.title ? `'${o.title}'` : "NULL"},
        ${o.yes ?? "NULL"}, ${o.no ?? "NULL"}, ${o.absent ?? "NULL"}, ${o.why ? `'${o.why}'` : "NULL"}, ${o.reason ? `'${o.reason}'` : "NULL"}, ${o.ticket ? `'${o.ticket}'` : "NULL"})`);
  };
  const count = "2 of 2 voted; 2 voted yes; it needed more than half of the votes cast.";
  prop("Ada", "enacted", 2, { title: "Eras end sooner", yes: 2, no: 0, absent: 0, why: count });
  prop("Bo", "failed", 2, { target: "403", kind: "repeal", yes: 0, no: 2, absent: 0, why: "2 of 2 voted; 0 voted yes; it needed more than half of the votes cast." });
  prop("Ada", "not_applied", 2, { target: "402.1", yes: 2, no: 0, absent: 0, why: count, reason: "its tests failed" });
  prop("Ada", "enacted", 3, { kind: "add", target: "200", new_num: "204", title: "Connect an AI", yes: 2, no: 0, absent: 0, why: count });
  prop("Bo", "approved", 3, { kind: "commission", target: "", yes: 2, no: 0, absent: 0, why: count, ticket: "t1" });
  prop("Bo", "on_ballot", 4, { target: "402.3", title: "Not counted yet" });
  // the night's rulings (rule 106.5): two under day 2, one under day 3, and one under day 1, which has no counted proposal
  const ruling = (day, n, q, rel, text) => {
    d1(state, `INSERT INTO chat_messages (game_id, player_id, agent, local_date, day, role, body, at) VALUES ('${gid}', '${pid("Ada")}', 'starling', '2026-11-10', ${day}, 'player', 'PRIVATE-CHAT-${day}-${n}', '2026-11-10T19:00:00.000Z')`);
    d1(state, `INSERT INTO escalations (game_id, agent, player_id, chat_message_id, category, reason, local_date, created_at, ruling_owed_at, answered_at, ruling_path, ruling_question, ruling_relies_on, ruling_text) SELECT '${gid}', 'starling', player_id, id, 'ruling', 'PRIVATE-REASON', '2026-11-10', '2026-11-10T19:00:00.000Z', '2026-11-10T19:00:01.000Z', '2026-11-11T08:0${n}:00.000Z', 'rulings/${day}-${n}.md', '${q}', '${rel}', '${text}' FROM chat_messages WHERE body = 'PRIVATE-CHAT-${day}-${n}'`);
  };
  ruling(3, 1, "Does a new rule take effect on the night it passes or the day after, when two proposals on the same ballot touch the same block of rules?", '["204","107.2"]', "It takes effect the night it passes (107.2). Both proposals on a ballot are applied in order, and a rule added by the first is in the rules the second reads.");
  ruling(2, 1, "Can a tie break to the older player?", '["104.3"]', "A tie is not a majority, so the proposal does not pass (104.3).");
  ruling(2, 2, "Is a failed repeal counted as a vote against the next one?", '["403"]', "No. Each proposal is counted alone (104.1).");
  ruling(1, 1, "Do Ghosts vote?", '[]', "No. A Ghost has no vote (604).");
  // that night's public lines (day 4's night had an empty ballot and still happened), and the newsletter issues (an issue is a Gremlin note: migration 0040). Issue N tells night N-1, so it sits under day N-1.
  const ev = (day, text, seq) => d1(state, `INSERT INTO events (game_id, kind, text, created_at, day, phase, night_seq) VALUES ('${gid}', 'note', '${text}', '2026-11-2${day}T08:00:0${seq}.000Z', ${day}, 'night', ${seq})`);
  ev(2, "W1 was approved. Ada paid 6 points.", 1); ev(2, "Era 1, Ada rules, ended (rule 402).", 2); ev(3, "A storm appears over 3N 2E.", 1); ev(4, "The Blob wandered to 2S 1W.", 1); ev(4, "Bo got a Flower (I1).", 2);
  d1(state, `INSERT INTO events (game_id, kind, text, created_at, day, phase, night_seq) VALUES ('${gid}', 'note', 'DAYLINE-OMEGA: ada moved.', '2026-11-22T20:00:00.000Z', 2, 'day', NULL)`);
  const issue = (day, text, comment) => {
    const q = (x) => x.replace(/'/g, "''");
    d1(state, `INSERT INTO notes (game_id, author_kind, body, day, at) VALUES ('${gid}', 'gremlin', '${q(text)}', ${day}, '2026-11-2${day}T08:15:00.000Z')`);
    const nid = d1(state, `SELECT id FROM notes WHERE game_id = '${gid}' AND body = '${q(text)}'`)[0].id;
    d1(state, `INSERT INTO newsletters (game_id, day, entry, rule, status, text, attempts, created_at, written_at, note_id) VALUES ('${gid}', ${day}, 'The Daily Gremlin', 208, 'written', '${q(text)}', 1, '2026-11-2${day}T08:00:00.000Z', '2026-11-2${day}T08:15:00.000Z', ${nid})`);
    if (comment) d1(state, `INSERT INTO notes (game_id, parent_id, author_kind, player_id, body, day, at) VALUES ('${gid}', ${nid}, 'player', '${pid("Bo")}', '${q(comment)}', ${day}, '2026-11-2${day}T09:00:00.000Z')`);
  };
  issue(3, "Night two was loud. The Era ended and the gremlin sulked about it for a paragraph.\n\nSecond paragraph of day three's issue, with more grumbling.", "Bo says: loud indeed");
  issue(4, "Night three was a storm and a shrug.\n\nMore of day four's issue.", null);
  issue(5, "Night four had nothing on the ballot and plenty in the dungeon. Roll for initiative.\n\nThe rest of day five's issue.", "Bo says: nice issue");   // today's: its thread is read by the Summary's load before History opens it
  const cookie = [...ada.jar].find(([k]) => k === "s|/shop")[1];
  const r = await promisify(execFile)(PYTHON, [ROOT + "/tests/browser-history.py", srv.base, shots || "-", cookie], { timeout: 280000, maxBuffer: 1 << 24 });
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
