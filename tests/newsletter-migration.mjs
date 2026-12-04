// Migration 0038 (the newsletters table; rule 106.1): proved on a database that already has data. Everything older is untouched, the new table takes an owed row and a written one, and refuses what the code also
// never writes (a second row for one day, a day under 1, an unknown status, text over 1500 characters, a game that does not exist). Reversible: DROP TABLE newsletters leaves the older tables as they were.
// Run: node tests/newsletter-migration.mjs. Local D1 only, in a throwaway directory this run creates.
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join as pjoin } from "node:path";
import { ROOT, newState } from "./lib.mjs";
import { localD1 } from "../scripts/local-d1.mjs";

let pass = 0, fail = 0;
const check = (name, ok, detail = "") => { if (ok) { pass++; console.log(`  ok    ${name}`); } else { fail++; console.log(`  FAIL  ${name}${detail ? "  -> " + detail : ""}`); } };
const J = JSON.stringify;

console.log("migration 0038 on a database with data");
const st = newState(), cfgDir = mkdtempSync(pjoin(tmpdir(), "promptocracy-mig38-"));
mkdirSync(pjoin(cfgDir, "m"));
const all = readdirSync(pjoin(ROOT, "migrations")).filter((f) => f.endsWith(".sql")).sort();
const last = all.find((f) => f.startsWith("0038"));
for (const f of all.filter((f) => f < "0038")) copyFileSync(pjoin(ROOT, "migrations", f), pjoin(cfgDir, "m", f));
const cfg = pjoin(cfgDir, "wrangler.toml");
writeFileSync(cfg, `name = "mig"\nmain = "${ROOT}/src/index.ts"\ncompatibility_date = "2026-11-01"\n[[d1_databases]]\nbinding = "DB"\ndatabase_name = "promptocracy"\ndatabase_id = "639f045e-df2d-406e-91a4-a1facc4ca2fe"\nmigrations_dir = "${cfgDir}/m"\n`);
const W = pjoin(ROOT, "node_modules/.bin/wrangler");
const run = (args) => execFileSync(W, [...args, "--config", cfg, "--local", "--persist-to", st], { cwd: cfgDir, encoding: "utf8", timeout: 60000, env: { ...process.env, CI: "1", NO_COLOR: "1", WRANGLER_SEND_METRICS: "false" } });
const sql = (s) => localD1(st, s);
const refused = (s) => { try { sql(s); return false; } catch { return true; } };
try {
  run(["d1", "migrations", "apply", "DB"]);
  sql(`INSERT INTO games (id, slug, name, repo, join_code, status, created_at, day) VALUES ('g1','one','One','a/c','ONE22222','playing','2026-01-01T00:00:00Z', 3), ('g2','two','Two','a/c','TWO22222','playing','2026-01-01T00:00:00Z', 1)`);
  sql(`INSERT INTO events (game_id, kind, text, created_at, day, phase) VALUES ('g1','joined','Ada joined.','x',1,'day')`);
  const snap = () => J(["games ORDER BY id", "events ORDER BY id"].map((t) => sql(`SELECT * FROM ${t}`)));
  const before = snap();
  check("the migration file exists and is the next number after 0037", !!last && all[all.length - 1] === last && all[all.length - 2].startsWith("0037"), all.slice(-2).join());
  copyFileSync(pjoin(ROOT, "migrations", last), pjoin(cfgDir, "m", last));
  run(["d1", "migrations", "apply", "DB"]);
  check("every game and event row is unchanged", snap() === before);
  check("the table is there and starts empty, the foreign keys intact", sql("SELECT name FROM sqlite_master WHERE name = 'newsletters'").length === 1 && sql("SELECT COUNT(*) AS n FROM newsletters")[0].n === 0 && sql("PRAGMA foreign_key_check").length === 0);
  const row = (v) => `INSERT INTO newsletters (game_id, day, entry, rule, status, text, created_at) VALUES ${v}`;
  check("an owed row (no text yet) and a written row are accepted", !refused(row(`('g1', 2, 'The Daily Gremlin', 208, 'owed', NULL, 'x')`)) && !refused(row(`('g1', 3, 'The Daily Gremlin', 208, 'written', 'An issue.', 'x')`)) && !refused(row(`('g2', 2, 'The Daily Gremlin', NULL, 'skipped', NULL, 'x')`)));
  check("a row starts with status owed and 0 attempts when the code says nothing else", (() => { sql(`INSERT INTO newsletters (game_id, day, entry, created_at) VALUES ('g1', 4, 'M', 'x')`); const r = sql("SELECT status, attempts FROM newsletters WHERE game_id = 'g1' AND day = 4")[0]; return r.status === "owed" && r.attempts === 0; })());
  check("a second row for one game and day is refused (one issue a day)", refused(row(`('g1', 2, 'The Daily Gremlin', 208, 'owed', NULL, 'x')`)));
  check("day 0, an unknown status, text over 1500 characters and a game that does not exist are refused",
    refused(row(`('g1', 0, 'M', 208, 'owed', NULL, 'x')`)) && refused(row(`('g1', 9, 'M', 208, 'sent', NULL, 'x')`)) && refused(row(`('g1', 9, 'M', 208, 'written', '${"x".repeat(1501)}', 'x')`)) && refused(row(`('nope', 2, 'M', 208, 'owed', NULL, 'x')`)));
  check("exactly 1500 characters are accepted", !refused(row(`('g1', 10, 'M', 208, 'written', '${"x".repeat(1500)}', 'x')`)));
  sql("DROP TABLE newsletters");
  check("down: dropping the table leaves the older tables as they were", snap() === before);
} catch (e) { fail++; console.log("  FAIL  harness error:", e?.stack || e); }
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
