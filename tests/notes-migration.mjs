// Migrations 0032 (notes and comments, rule 805) and 0033 (notes.reply_to, rule 805.2): proved on a database that already has data. Everything older is untouched, the new table takes a note and a comment under it, and the table itself
// refuses what the routes also refuse (a comment on a comment, a comment under another game's note, a player post with no player, a bad length, a bad author kind). Reversible: dropping the reply_to column, then the table
// and its trigger, leaves the older tables as they were. Run: node tests/notes-migration.mjs. Local D1 only, in a throwaway directory this run creates.
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { scratchDir } from "./scratch.mjs";
import { tmpdir } from "node:os";
import { join as pjoin, sep } from "node:path";
import { ROOT, newState } from "./lib.mjs";
import { localD1 } from "../scripts/local-d1.mjs";

let pass = 0, fail = 0;
const check = (name, ok, detail = "") => { if (ok) { pass++; console.log(`  ok    ${name}`); } else { fail++; console.log(`  FAIL  ${name}${detail ? "  -> " + detail : ""}`); } };
const J = JSON.stringify;

console.log("migration 0032 on a database with data");
const st = newState(), cfgDir = scratchDir("promptocracy-mig32-");
try {
  mkdirSync(pjoin(cfgDir, "m"));
  const all = readdirSync(pjoin(ROOT, "migrations")).filter((f) => f.endsWith(".sql")).sort();
  const last = all.find((f) => f.startsWith("0032")), reply = all.find((f) => f.startsWith("0033"));
  for (const f of all.filter((f) => f < "0032")) copyFileSync(pjoin(ROOT, "migrations", f), pjoin(cfgDir, "m", f));
  const cfg = pjoin(cfgDir, "wrangler.toml");
  writeFileSync(cfg, `name = "mig"\nmain = "${ROOT}/src/index.ts"\ncompatibility_date = "2026-11-01"\n[[d1_databases]]\nbinding = "DB"\ndatabase_name = "promptocracy"\ndatabase_id = "639f045e-df2d-406e-91a4-a1facc4ca2fe"\nmigrations_dir = "${cfgDir}/m"\n`);
  const W = pjoin(ROOT, "node_modules/.bin/wrangler");
  const run = (args) => execFileSync(W, [...args, "--config", cfg, "--local", "--persist-to", st], { cwd: cfgDir, encoding: "utf8", timeout: 60000, env: { ...process.env, CI: "1", NO_COLOR: "1", WRANGLER_SEND_METRICS: "false" } });
  const sql = (s) => localD1(st, s); // in-process on the same state dir (scripts/local-d1.mjs), not a wrangler spawn per statement
  const refused = (s) => { try { sql(s); return false; } catch { return true; } };
  run(["d1", "migrations", "apply", "DB"]);

  sql(`INSERT INTO games (id, slug, name, repo, join_code, status, created_at, day) VALUES ('g1','one','One','a/c','ONE22222','playing','2026-01-01T00:00:00Z', 3), ('g2','two','Two','a/c','TWO22222','playing','2026-01-01T00:00:00Z', 1)`);
  sql(`INSERT INTO players (id, game_id, email, display_name, color, turn_order, joined_at, x, y) VALUES ('p0','g1','a@x.test','Ada','teal',0,'2026-01-01T00:00:00Z',0,0), ('p1','g1','b@x.test','Bo','cobalt',1,'2026-01-01T00:00:00Z',1,0), ('p2','g2','c@x.test','Cy','jade',0,'2026-01-01T00:00:00Z',0,0)`);
  sql(`INSERT INTO events (game_id, kind, text, created_at, day, phase) VALUES ('g1','joined','Ada joined.','x',1,'day')`);
  const snap = () => J(["games ORDER BY id", "players ORDER BY id", "events ORDER BY id"].map((t) => sql(`SELECT * FROM ${t}`)));
  const before = snap();
  copyFileSync(pjoin(ROOT, "migrations", last), pjoin(cfgDir, "m", last));
  run(["d1", "migrations", "apply", "DB"]);

  check("every game, player and event row is unchanged", snap() === before);
  check("the table, its two indexes and its trigger are there", sql("SELECT name FROM sqlite_master WHERE name IN ('notes','notes_list','notes_comments','notes_one_level')").length === 4);
  check("it starts empty and the foreign keys are intact", sql("SELECT COUNT(*) AS n FROM notes")[0].n === 0 && sql("PRAGMA foreign_key_check").length === 0);

  const note = (extra) => `INSERT INTO notes (game_id, parent_id, author_kind, player_id, body, day, at) VALUES ${extra}`;
  check("a player's note, a Chalant note and a Gremlin note (no day before day 1) are accepted", !refused(note(`('g1', NULL, 'player', 'p0', 'hello', 3, 'x')`)) && !refused(note(`('g1', NULL, 'chalant', NULL, 'night note', 3, 'x')`)) && !refused(note(`('g2', NULL, 'gremlin', NULL, 'g', NULL, 'x')`)));
  const n1 = sql("SELECT id FROM notes WHERE body = 'hello'")[0].id, other = sql("SELECT id FROM notes WHERE body = 'g'")[0].id;
  check("a comment under a note of the same game is accepted", !refused(note(`('g1', ${n1}, 'player', 'p1', 'reply', 3, 'x')`)));
  const c1 = sql("SELECT id FROM notes WHERE body = 'reply'")[0].id;
  check("a comment on a comment, a comment on a missing note and a comment under another game's note are refused",
    refused(note(`('g1', ${c1}, 'player', 'p1', 'deep', 3, 'x')`)) && refused(note(`('g1', 99999, 'player', 'p1', 'ghost', 3, 'x')`)) && refused(note(`('g1', ${other}, 'player', 'p1', 'cross', 3, 'x')`)));
  check("a player post needs its player, a Gremlin or Chalant post can't have one, and the player must be in the game",
    refused(note(`('g1', NULL, 'player', NULL, 'x', 3, 'x')`)) && refused(note(`('g1', NULL, 'gremlin', 'p0', 'x', 3, 'x')`)) && refused(note(`('g1', NULL, 'player', 'p2', 'x', 3, 'x')`)));
  check("the length CHECK: empty and 2001 characters are refused, 1 and 2000 are fine; an unknown author kind is refused",
    refused(note(`('g1', NULL, 'chalant', NULL, '', 3, 'x')`)) && refused(note(`('g1', NULL, 'chalant', NULL, '${"x".repeat(2001)}', 3, 'x')`)) && !refused(note(`('g1', NULL, 'chalant', NULL, 'x', 3, 'x')`)) && !refused(note(`('g1', NULL, 'chalant', NULL, '${"x".repeat(2000)}', 3, 'x')`))
    && refused(note(`('g1', NULL, 'robot', NULL, 'x', 3, 'x')`)));
  check("hidden_at is the only thing a hide changes (reversible by hand), and the row stays", !refused(`UPDATE notes SET hidden_at = 'x' WHERE id = ${n1}`) && sql(`SELECT body, hidden_at FROM notes WHERE id = ${n1}`)[0].hidden_at === "x" && !refused(`UPDATE notes SET hidden_at = NULL WHERE id = ${n1}`));
  // 0033: a nullable column on rows that already exist
  const rowsBefore = J(sql("SELECT id, game_id, parent_id, author_kind, player_id, body, day, at, hidden_at FROM notes ORDER BY id"));
  copyFileSync(pjoin(ROOT, "migrations", reply), pjoin(cfgDir, "m", reply));
  run(["d1", "migrations", "apply", "DB"]);
  check("0033 adds reply_to and every existing post is unchanged, its reply_to NULL", sql("SELECT name FROM pragma_table_info('notes') WHERE name = 'reply_to'").length === 1
    && sql("SELECT COUNT(*) AS n FROM notes WHERE reply_to IS NOT NULL")[0].n === 0 && J(sql("SELECT id, game_id, parent_id, author_kind, player_id, body, day, at, hidden_at FROM notes ORDER BY id")) === rowsBefore);
  check("a Gremlin comment records the post it answers (a note, or a comment) and still obeys the one-level trigger",
    !refused(`INSERT INTO notes (game_id, parent_id, author_kind, body, day, at, reply_to) VALUES ('g1', ${n1}, 'gremlin', 'answer to the note', 3, 'x', ${n1})`)
    && sql("SELECT reply_to FROM notes WHERE body = 'answer to the note'")[0].reply_to === n1
    && refused(`INSERT INTO notes (game_id, parent_id, author_kind, body, at, reply_to) VALUES ('g1', ${c1}, 'gremlin', 'deep', 'x', ${c1})`));
  sql("ALTER TABLE notes DROP COLUMN reply_to");
  check("the 0033 down (DROP COLUMN reply_to) leaves every post, the indexes and the trigger", sql("SELECT name FROM pragma_table_info('notes') WHERE name = 'reply_to'").length === 0
    && sql("SELECT name FROM sqlite_master WHERE name IN ('notes','notes_list','notes_comments','notes_one_level')").length === 4 && sql("SELECT COUNT(*) AS n FROM notes WHERE body = 'answer to the note'")[0].n === 1);
  const down = () => sql("DROP TRIGGER notes_one_level; DROP TABLE notes");
  down();
  check("the down migration (drop the trigger and the table) leaves the older tables as they were", snap() === before && sql("SELECT name FROM sqlite_master WHERE name LIKE 'notes%'").length === 0);

} catch (e) {
  fail++; console.log("  FAIL  migration harness:", e?.message || e);
} finally {
  for (const d of [st, cfgDir]) { if (d.startsWith(tmpdir() + sep) && /promptocracy-/.test(d)) try { rmSync(d, { recursive: true, force: true }); } catch {} }
}
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
