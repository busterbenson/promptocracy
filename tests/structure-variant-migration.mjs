// Migration 0042 (structures.variant; a structure placed in one of its entry's saved drawings): proved on a database that already has data. Every structure row is
// unchanged and starts with no variant (NULL = the default drawing); the column takes 0 to 19 and refuses anything else. Reversible by hand: ALTER TABLE structures DROP COLUMN variant.
// Run: node tests/structure-variant-migration.mjs. Local D1 only, in a throwaway directory this run creates.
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

console.log("migration 0042 on a database with data");
const st = newState(), cfgDir = scratchDir("promptocracy-mig42-");
mkdirSync(pjoin(cfgDir, "m"));
const all = readdirSync(pjoin(ROOT, "migrations")).filter((f) => f.endsWith(".sql")).sort();
const last = all.find((f) => f.startsWith("0042"));
for (const f of all.filter((f) => f < "0042")) copyFileSync(pjoin(ROOT, "migrations", f), pjoin(cfgDir, "m", f));
const cfg = pjoin(cfgDir, "wrangler.toml");
writeFileSync(cfg, `name = "mig"\nmain = "${ROOT}/src/index.ts"\ncompatibility_date = "2026-11-01"\n[[d1_databases]]\nbinding = "DB"\ndatabase_name = "promptocracy"\ndatabase_id = "639f045e-df2d-406e-91a4-a1facc4ca2fe"\nmigrations_dir = "${cfgDir}/m"\n`);
const W = pjoin(ROOT, "node_modules/.bin/wrangler");
const run = (args) => execFileSync(W, [...args, "--config", cfg, "--local", "--persist-to", st], { cwd: cfgDir, encoding: "utf8", timeout: 60000, env: { ...process.env, CI: "1", NO_COLOR: "1", WRANGLER_SEND_METRICS: "false" } });
const sql = (s) => localD1(st, s);
try {
  run(["d1", "migrations", "apply", "DB"]);
  sql(`INSERT INTO games (id, slug, name, repo, join_code, status, created_at, day) VALUES ('g1','one','One','a/c','ONE22222','playing','2026-01-01T00:00:00Z', 3)`);
  sql(`INSERT INTO structures (game_id, entry_id, x, y, z, w, h, placed_day) VALUES ('g1','S1',0,0,0,1,1,1), ('g1','S2',3,3,0,2,2,2)`);
  const snap = () => J(sql("SELECT id, game_id, entry_id, x, y, z, w, h, placed_day, gone_day FROM structures ORDER BY id"));
  const before = snap();
  check("the migration file exists and follows 0041 or the last one before it", !!last && all[all.indexOf(last) - 1] < last, all.slice(-3).join());
  copyFileSync(pjoin(ROOT, "migrations", last), pjoin(cfgDir, "m", last));
  run(["d1", "migrations", "apply", "DB"]);
  check("every structure row is unchanged", snap() === before);
  check("every existing structure starts with no variant (NULL)", sql("SELECT COUNT(*) AS n FROM structures WHERE variant IS NULL")[0].n === 2);
  sql("INSERT INTO structures (game_id, entry_id, x, y, z, w, h, placed_day) VALUES ('g1','S3',5,5,0,1,1,3)");
  check("a structure the code inserts without the column starts with no variant", sql("SELECT variant FROM structures WHERE entry_id = 'S3'")[0].variant === null);
  for (const v of [0, 19]) { sql(`UPDATE structures SET variant = ${v} WHERE entry_id = 'S1'`); check(`variant ${v} is accepted`, sql("SELECT variant FROM structures WHERE entry_id = 'S1'")[0].variant === v); }
  for (const v of [-1, 20]) { let refused = false; try { sql(`UPDATE structures SET variant = ${v} WHERE entry_id = 'S1'`); } catch { refused = true; } check(`variant ${v} is refused`, refused && sql("SELECT variant FROM structures WHERE entry_id = 'S1'")[0].variant === 19); }
  let insRefused = false; try { sql("INSERT INTO structures (game_id, entry_id, x, y, z, w, h, variant, placed_day) VALUES ('g1','S4',6,6,0,1,1,20,3)"); } catch { insRefused = true; }
  check("an INSERT with variant 20 is refused too", insRefused);
  check("the foreign keys are intact", sql("PRAGMA foreign_key_check").length === 0);
} catch (e) { fail++; console.log("  FAIL  harness error:", e?.stack || e); }
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
