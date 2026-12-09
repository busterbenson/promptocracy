// Migration 0037 (catalog_art.scale takes the class `big`): proved on a database that already has data. The rebuild keeps every row (the stored classes tiny, small, medium, large, huge and NULL stay as they
// were), the primary key and the other CHECKs; the column now takes 'big' and still refuses any word that is not a class. Local D1 only, in a throwaway directory this run creates.
// Run: node tests/catalog-art-scale-migration.mjs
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

console.log("migration 0037 on a database with data");
const st = newState(), cfgDir = scratchDir("promptocracy-mig37-");
try {
  mkdirSync(pjoin(cfgDir, "m"));
  const all = readdirSync(pjoin(ROOT, "migrations")).filter((f) => f.endsWith(".sql")).sort();
  const last = all.find((f) => f.startsWith("0037"));
  for (const f of all.filter((f) => f < "0037")) copyFileSync(pjoin(ROOT, "migrations", f), pjoin(cfgDir, "m", f));
  const cfg = pjoin(cfgDir, "wrangler.toml");
  writeFileSync(cfg, `name = "mig"\nmain = "${ROOT}/src/index.ts"\ncompatibility_date = "2026-11-01"\n[[d1_databases]]\nbinding = "DB"\ndatabase_name = "promptocracy"\ndatabase_id = "639f045e-df2d-406e-91a4-a1facc4ca2fe"\nmigrations_dir = "${cfgDir}/m"\n`);
  const W = pjoin(ROOT, "node_modules/.bin/wrangler");
  const run = (args) => execFileSync(W, [...args, "--config", cfg, "--local", "--persist-to", st], { cwd: cfgDir, encoding: "utf8", timeout: 60000, env: { ...process.env, CI: "1", NO_COLOR: "1", WRANGLER_SEND_METRICS: "false" } });
  const sql = (s) => localD1(st, s);
  const refused = (s) => { try { sql(s); return false; } catch { return true; } };
  run(["d1", "migrations", "apply", "DB"]);
  sql(`INSERT INTO games (id, slug, name, repo, join_code, status, created_at, day) VALUES ('g1','one','One','a/c','ONE22222','playing','2026-01-01T00:00:00Z', 3)`);
  const row = (id, scale, extra = "") => `INSERT INTO catalog_art (game_id, entry_id, name, kind, state, prompt, look, hash, started_at, scale${extra ? ", ended_at" : ""}) VALUES ('g1','${id}','N${id}','structure','done','a thing','soft', '${"a".repeat(64)}', 't', ${scale === null ? "NULL" : `'${scale}'`}${extra ? `, '${extra}'` : ""})`;
  const classes = ["tiny", "small", "medium", "large", "huge", null];
  classes.forEach((c, i) => sql(row(`S${i + 1}`, c, "t2")));
  check("before: 'big' is refused by 0036's CHECK", refused(row("S9", "big")));
  const before = J(sql("SELECT * FROM catalog_art ORDER BY entry_id"));
  // the new migration (the file under test), applied through wrangler's own runner
  copyFileSync(pjoin(ROOT, "migrations", last), pjoin(cfgDir, "m", last));
  run(["d1", "migrations", "apply", "DB"]);
  check("every row is kept as it was (the stored classes and NULL, every other column)", J(sql("SELECT * FROM catalog_art ORDER BY entry_id")) === before && sql("SELECT COUNT(*) AS n FROM catalog_art")[0].n === 6, before);
  check("the columns are the same, in the same order, with scale last", J(sql("SELECT name FROM pragma_table_info('catalog_art')").map((r) => r.name)) === J(["game_id", "entry_id", "name", "kind", "state", "prompt", "look", "hash", "reason", "model", "started_at", "ended_at", "scale"]));
  check("'big' is now a class", !refused(row("S7", "big")) && sql("SELECT scale FROM catalog_art WHERE entry_id = 'S7'")[0].scale === "big");
  check("a word that is not a class is still refused (Big, gigantic, a number, empty)", ["Big", "gigantic", "3", ""].every((w) => refused(row("S8", w))));
  check("the other CHECKs and the key hold: a bad state, a bad entry id, a short hash and a second row for the same entry are refused", refused(row("S1", "tiny")) && refused(row("S10", null).replace("'done'", "'weird'")) && refused(row("X1", null)) && refused(row("S11", null).replace(/'a{64}'/, "'abc'")));
  check("no leftover table", sql("SELECT name FROM sqlite_master WHERE name = 'catalog_art_new'").length === 0);
} catch (e) {
  fail++; console.log("  FAIL  migration harness:", e?.message || e);
} finally {
  for (const d of [st, cfgDir]) { if (d.startsWith(tmpdir() + sep) && /promptocracy-/.test(d)) try { rmSync(d, { recursive: true, force: true }); } catch {} }
}
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
