// Migration 0041 (tiles.hills; how many hills a tile has): proved on a database that already has data. Every tile row is unchanged and starts with no count (NULL);
// the column takes a whole number 0 to 20, refuses anything else, and goes back to NULL. Reversible by hand: ALTER TABLE tiles DROP COLUMN hills.
// Run: node tests/tile-hills-migration.mjs. Local D1 only, in a throwaway directory this run creates.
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

console.log("migration 0041 on a database with data");
const st = newState(), cfgDir = scratchDir("promptocracy-mig41-");
mkdirSync(pjoin(cfgDir, "m"));
const all = readdirSync(pjoin(ROOT, "migrations")).filter((f) => f.endsWith(".sql")).sort();
const last = all.find((f) => f.startsWith("0041"));
for (const f of all.filter((f) => f < "0041")) copyFileSync(pjoin(ROOT, "migrations", f), pjoin(cfgDir, "m", f));
const cfg = pjoin(cfgDir, "wrangler.toml");
writeFileSync(cfg, `name = "mig"\nmain = "${ROOT}/src/index.ts"\ncompatibility_date = "2026-11-01"\n[[d1_databases]]\nbinding = "DB"\ndatabase_name = "promptocracy"\ndatabase_id = "639f045e-df2d-406e-91a4-a1facc4ca2fe"\nmigrations_dir = "${cfgDir}/m"\n`);
const W = pjoin(ROOT, "node_modules/.bin/wrangler");
const run = (args) => execFileSync(W, [...args, "--config", cfg, "--local", "--persist-to", st], { cwd: cfgDir, encoding: "utf8", timeout: 60000, env: { ...process.env, CI: "1", NO_COLOR: "1", WRANGLER_SEND_METRICS: "false" } });
const sql = (s) => localD1(st, s);
try {
  run(["d1", "migrations", "apply", "DB"]);
  sql(`INSERT INTO games (id, slug, name, repo, join_code, status, created_at, day) VALUES ('g1','one','One','a/c','ONE22222','playing','2026-01-01T00:00:00Z', 3)`);
  sql(`INSERT INTO tiles (game_id, x, y, z, charted_at, entry_id) VALUES ('g1',0,0,0,'2026-01-01T00:00:00Z',NULL), ('g1',1,0,0,'2026-01-01T00:00:00Z','T4'), ('g1',2,0,1,'2026-01-01T00:00:00Z',NULL)`);
  const snap = () => J(sql("SELECT game_id, x, y, z, charted_at, entry_id FROM tiles ORDER BY x, y, z"));
  const before = snap();
  check("the migration file exists and follows 0040", !!last && all[all.indexOf(last) - 1].startsWith("0040"), all.slice(-3).join());
  copyFileSync(pjoin(ROOT, "migrations", last), pjoin(cfgDir, "m", last));
  run(["d1", "migrations", "apply", "DB"]);
  check("every tile row is unchanged", snap() === before);
  check("every existing tile has no count (hills is NULL)", sql("SELECT COUNT(*) AS n FROM tiles WHERE hills IS NULL")[0].n === 3);
  sql("INSERT INTO tiles (game_id, x, y, z, charted_at) VALUES ('g1',3,0,0,'2026-01-01T00:00:00Z')");
  check("a tile the code inserts without the column has no count", sql("SELECT hills FROM tiles WHERE x = 3")[0].hills === null);
  sql("UPDATE tiles SET hills = 0 WHERE x = 0; UPDATE tiles SET hills = 20 WHERE x = 1");
  check("the column takes 0 and 20 for single tiles and leaves the others", J(sql("SELECT x, hills FROM tiles WHERE hills IS NOT NULL ORDER BY x")) === J([{ x: 0, hills: 0 }, { x: 1, hills: 20 }]));
  const bad = (v) => { try { sql(`UPDATE tiles SET hills = ${v} WHERE x = 2`); return false; } catch { return true; } };
  check("a negative count or one over 20 is refused by the database", bad(-1) && bad(21) && sql("SELECT hills FROM tiles WHERE x = 2")[0].hills === null);
  check("the foreign keys are intact", sql("PRAGMA foreign_key_check").length === 0);
} catch (e) { fail++; console.log("  FAIL  harness error:", e?.stack || e); }
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
