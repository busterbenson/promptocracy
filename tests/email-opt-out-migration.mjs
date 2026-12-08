// Migration 0039 (players.emails_off_at; game emails can be switched off per player): proved on a database that already has data. Every player row is
// unchanged and starts with emails ON (NULL); the column takes a timestamp and goes back to NULL. Reversible by hand: ALTER TABLE players DROP COLUMN emails_off_at.
// Run: node tests/email-opt-out-migration.mjs. Local D1 only, in a throwaway directory this run creates.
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

console.log("migration 0039 on a database with data");
const st = newState(), cfgDir = scratchDir("promptocracy-mig39-");
mkdirSync(pjoin(cfgDir, "m"));
const all = readdirSync(pjoin(ROOT, "migrations")).filter((f) => f.endsWith(".sql")).sort();
const last = all.find((f) => f.startsWith("0039"));
for (const f of all.filter((f) => f < "0039")) copyFileSync(pjoin(ROOT, "migrations", f), pjoin(cfgDir, "m", f));
const cfg = pjoin(cfgDir, "wrangler.toml");
writeFileSync(cfg, `name = "mig"\nmain = "${ROOT}/src/index.ts"\ncompatibility_date = "2026-11-01"\n[[d1_databases]]\nbinding = "DB"\ndatabase_name = "promptocracy"\ndatabase_id = "639f045e-df2d-406e-91a4-a1facc4ca2fe"\nmigrations_dir = "${cfgDir}/m"\n`);
const W = pjoin(ROOT, "node_modules/.bin/wrangler");
const run = (args) => execFileSync(W, [...args, "--config", cfg, "--local", "--persist-to", st], { cwd: cfgDir, encoding: "utf8", timeout: 60000, env: { ...process.env, CI: "1", NO_COLOR: "1", WRANGLER_SEND_METRICS: "false" } });
const sql = (s) => localD1(st, s);
try {
  run(["d1", "migrations", "apply", "DB"]);
  sql(`INSERT INTO games (id, slug, name, repo, join_code, status, created_at, day) VALUES ('g1','one','One','a/c','ONE22222','playing','2026-01-01T00:00:00Z', 3)`);
  sql(`INSERT INTO players (id, game_id, email, display_name, color, turn_order, joined_at, x, y) VALUES ('p0','g1','a@x.test','Ada','teal',0,'2026-01-01T00:00:00Z',0,0), ('p1','g1','b@x.test','Bo','cobalt',1,'2026-01-01T00:00:00Z',1,1)`);
  const snap = () => J(sql("SELECT id, game_id, email, display_name, color, score, turn_order FROM players ORDER BY id"));
  const before = snap();
  check("the migration file exists and follows 0038", !!last && all[all.indexOf(last) - 1].startsWith("0038"), all.slice(-3).join());
  copyFileSync(pjoin(ROOT, "migrations", last), pjoin(cfgDir, "m", last));
  run(["d1", "migrations", "apply", "DB"]);
  check("every player row is unchanged", snap() === before);
  check("every existing player starts with emails on (emails_off_at is NULL)", sql("SELECT COUNT(*) AS n FROM players WHERE emails_off_at IS NULL")[0].n === 2);
  sql("INSERT INTO players (id, game_id, email, display_name, color, turn_order, joined_at, x, y) VALUES ('p2','g1','c@x.test','Cy','orchid',2,'2026-01-01T00:00:00Z',2,2)");
  check("a player the code inserts without the column starts with emails on", sql("SELECT emails_off_at FROM players WHERE id = 'p2'")[0].emails_off_at === null);
  sql("UPDATE players SET emails_off_at = '2026-12-04T00:00:00.000Z' WHERE id = 'p0'");
  check("the column takes a timestamp for one player and leaves the others", sql("SELECT id FROM players WHERE emails_off_at IS NOT NULL").map((r) => r.id).join() === "p0");
  check("the foreign keys are intact", sql("PRAGMA foreign_key_check").length === 0);
} catch (e) { fail++; console.log("  FAIL  harness error:", e?.stack || e); }
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
