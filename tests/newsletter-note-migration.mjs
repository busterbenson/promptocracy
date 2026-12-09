// Migration 0040 (newsletters.note_id: an issue's comments are a Gremlin note's comments; rule 805.1): proved on a database that already has issues. Every older row is untouched and starts with no note, the column
// takes a note id and clears again, and it is plain (no foreign key, so a note can be hidden or removed without touching the issue). Reversible: DROP COLUMN leaves the table as it was.
// Run: node tests/newsletter-note-migration.mjs. Local D1 only, in a throwaway directory this run creates.
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { scratchDir } from "./scratch.mjs";
import { tmpdir } from "node:os";
import { join as pjoin } from "node:path";
import { ROOT, newState } from "./lib.mjs";
import { localD1 } from "../scripts/local-d1.mjs";

let pass = 0, fail = 0;
const check = (name, ok, detail = "") => { if (ok) { pass++; console.log(`  ok    ${name}`); } else { fail++; console.log(`  FAIL  ${name}${detail ? "  -> " + detail : ""}`); } };
const J = JSON.stringify;

console.log("migration 0040 on a database with issues");
const st = newState(), cfgDir = scratchDir("promptocracy-mig40-");
mkdirSync(pjoin(cfgDir, "m"));
const all = readdirSync(pjoin(ROOT, "migrations")).filter((f) => f.endsWith(".sql")).sort();
const last = all.find((f) => f.startsWith("0040"));
for (const f of all.filter((f) => f < "0040")) copyFileSync(pjoin(ROOT, "migrations", f), pjoin(cfgDir, "m", f));
const cfg = pjoin(cfgDir, "wrangler.toml");
writeFileSync(cfg, `name = "mig"\nmain = "${ROOT}/src/index.ts"\ncompatibility_date = "2026-11-01"\n[[d1_databases]]\nbinding = "DB"\ndatabase_name = "promptocracy"\ndatabase_id = "639f045e-df2d-406e-91a4-a1facc4ca2fe"\nmigrations_dir = "${cfgDir}/m"\n`);
const W = pjoin(ROOT, "node_modules/.bin/wrangler");
const run = (args) => execFileSync(W, [...args, "--config", cfg, "--local", "--persist-to", st], { cwd: cfgDir, encoding: "utf8", timeout: 60000, env: { ...process.env, CI: "1", NO_COLOR: "1", WRANGLER_SEND_METRICS: "false" } });
const sql = (s) => localD1(st, s);
try {
  run(["d1", "migrations", "apply", "DB"]);
  sql(`INSERT INTO games (id, slug, name, repo, join_code, status, created_at, day) VALUES ('g1','one','One','a/c','ONE22222','playing','2026-01-01T00:00:00Z', 3)`);
  sql(`INSERT INTO newsletters (game_id, day, entry, rule, status, text, attempts, created_at, written_at) VALUES ('g1', 2, 'The Daily Gremlin', 208, 'written', 'An issue.', 1, 'x', 'y'), ('g1', 3, 'The Daily Gremlin', 208, 'owed', NULL, 0, 'x', NULL)`);
  sql(`INSERT INTO notes (game_id, author_kind, body, day, at) VALUES ('g1', 'gremlin', 'A note.', 3, 'x')`);
  const snap = () => J(["games ORDER BY id", "newsletters ORDER BY day", "notes ORDER BY id"].map((t) => sql(`SELECT * FROM ${t}`)));
  const before = snap();
  check("the migration file exists and follows 0039", !!last && all[all.indexOf(last) - 1].startsWith("0039"), all.slice(-3).join());
  copyFileSync(pjoin(ROOT, "migrations", last), pjoin(cfgDir, "m", last));
  run(["d1", "migrations", "apply", "DB"]);
  const cols = sql("PRAGMA table_info(newsletters)").map((c) => c.name);
  check("newsletters has the new column, nullable, and nothing else changed in its shape", cols.includes("note_id") && sql("PRAGMA table_info(newsletters)").find((c) => c.name === "note_id").notnull === 0 && cols.length === 13, cols.join());
  check("every older row is as it was, and none has a note", sql("SELECT COUNT(*) AS n FROM newsletters WHERE note_id IS NULL")[0].n === 2 && J(sql("SELECT * FROM games")) === J(JSON.parse(before)[0]) && J(sql("SELECT * FROM notes")) === J(JSON.parse(before)[2]));
  sql("UPDATE newsletters SET note_id = 1 WHERE game_id = 'g1' AND day = 2");
  check("the column takes a note id and clears again", sql("SELECT note_id FROM newsletters WHERE day = 2")[0].note_id === 1 && (sql("UPDATE newsletters SET note_id = NULL WHERE day = 2"), sql("SELECT note_id FROM newsletters WHERE day = 2")[0].note_id === null));
  sql("UPDATE newsletters SET note_id = 99999 WHERE day = 2");
  check("it is a plain integer, with no foreign key: a note id that is gone (or never was) is accepted, so hiding or removing a note never blocks the issue", sql("PRAGMA foreign_key_check").length === 0 && sql("SELECT note_id FROM newsletters WHERE day = 2")[0].note_id === 99999);
  sql("UPDATE newsletters SET note_id = NULL");
  sql("ALTER TABLE newsletters DROP COLUMN note_id");
  check("down: dropping the column leaves the data as it was", snap() === before);
} catch (e) { fail++; console.log("  FAIL  harness error:", e?.stack || e); }
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
