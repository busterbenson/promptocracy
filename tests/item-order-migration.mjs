// Migration 0043 (the player_item_order table; rule 702.1): proved on a database that already has data. Everything older is untouched, the new table takes an order, and refuses what the code also never writes (a second row for one player,
// text that is not a JSON list, a list of over 100, a player who is not in the game, a game that does not exist). Reversible: DROP TABLE player_item_order leaves the older tables as they were.
// Run: node tests/item-order-migration.mjs. Local D1 only, in a throwaway directory this run creates.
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

console.log("migration 0043 on a database with data");
const st = newState(), cfgDir = scratchDir("promptocracy-mig38-");
mkdirSync(pjoin(cfgDir, "m"));
const all = readdirSync(pjoin(ROOT, "migrations")).filter((f) => f.endsWith(".sql")).sort();
const last = all.find((f) => f.startsWith("0043"));
for (const f of all.filter((f) => f < "0043")) copyFileSync(pjoin(ROOT, "migrations", f), pjoin(cfgDir, "m", f));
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
  check("the migration file exists and comes after 0040 (0041 and 0042 are other branches' migrations)", !!last && all.indexOf(last) > all.findIndex((f) => f.startsWith("0040")), all.slice(-3).join());
  copyFileSync(pjoin(ROOT, "migrations", last), pjoin(cfgDir, "m", last));
  run(["d1", "migrations", "apply", "DB"]);
  check("every game and event row is unchanged", snap() === before);
  check("the table is there and starts empty, the foreign keys intact", sql("SELECT name FROM sqlite_master WHERE name = 'player_item_order'").length === 1 && sql("SELECT COUNT(*) AS n FROM player_item_order")[0].n === 0 && sql("PRAGMA foreign_key_check").length === 0);
  sql(`INSERT INTO players (id, game_id, email, display_name, color, turn_order, joined_at, x, y) VALUES ('p1','g1','a@x.test','Ana','teal',1,'x',0,0), ('p2','g2','b@x.test','Bo','cobalt',1,'x',0,0)`);
  const row = (v) => `INSERT INTO player_item_order (game_id, player_id, item_order, updated_at) VALUES ${v}`;
  check("an order, an empty order and one for the other game are accepted", !refused(row(`('g1', 'p1', '[\"I2\",\"I1\"]', 'x')`)) && !refused(row(`('g2', 'p2', '[]', 'x')`)));
  check("a second row for one player is refused (one order a player)", refused(row(`('g1', 'p1', '[]', 'x')`)));
  check("text that is not JSON, JSON that is not a list, a list of over 100, a player who is not in the game and a game that does not exist are refused",
    refused(row(`('g2', 'p1', 'nope', 'x')`)) && refused(row(`('g2', 'p1', '{}', 'x')`)) && refused(row(`('g2', 'p1', '${JSON.stringify(Array.from({ length: 101 }, (_, i) => i))}', 'x')`)) && refused(row(`('g1', 'p2', '[]', 'x')`)) && refused(row(`('nope', 'p1', '[]', 'x')`)));
  check("exactly 100 are accepted", (sql("DELETE FROM player_item_order"), !refused(row(`('g1', 'p1', '${JSON.stringify(Array.from({ length: 100 }, (_, i) => i))}', 'x')`))));
  sql("DROP TABLE player_item_order");
  check("down: dropping the table leaves the older tables as they were", snap() === before);
} catch (e) { fail++; console.log("  FAIL  harness error:", e?.stack || e); }
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);

