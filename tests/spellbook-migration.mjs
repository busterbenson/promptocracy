// Migration 0035 (item_moves takes kind 'move'; item_names; item_spells; rule 704.1): proved on a database that already has data. The item_moves rebuild keeps every row (same ids), the indexes and the foreign keys; a give
// and a grant still read as they did and the unique grant id still holds; the table now takes a 'move' and still refuses any other kind; item_names is once per item and 1..40 characters; item_spells is one waiting spell per
// caster and item, with the length CHECKs. Reversible by hand (the down in the migration's header). Run: node tests/spellbook-migration.mjs. Local D1 only, in a throwaway directory this run creates.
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

console.log("migration 0035 on a database with data");
const st = newState(), cfgDir = scratchDir("promptocracy-mig35-");
try {
  mkdirSync(pjoin(cfgDir, "m"));
  const all = readdirSync(pjoin(ROOT, "migrations")).filter((f) => f.endsWith(".sql")).sort();
  const last = all.find((f) => f.startsWith("0035"));
  for (const f of all.filter((f) => f < "0035")) copyFileSync(pjoin(ROOT, "migrations", f), pjoin(cfgDir, "m", f));
  const cfg = pjoin(cfgDir, "wrangler.toml");
  writeFileSync(cfg, `name = "mig"\nmain = "${ROOT}/src/index.ts"\ncompatibility_date = "2026-11-01"\n[[d1_databases]]\nbinding = "DB"\ndatabase_name = "promptocracy"\ndatabase_id = "639f045e-df2d-406e-91a4-a1facc4ca2fe"\nmigrations_dir = "${cfgDir}/m"\n`);
  const W = pjoin(ROOT, "node_modules/.bin/wrangler");
  const run = (args) => execFileSync(W, [...args, "--config", cfg, "--local", "--persist-to", st], { cwd: cfgDir, encoding: "utf8", timeout: 60000, env: { ...process.env, CI: "1", NO_COLOR: "1", WRANGLER_SEND_METRICS: "false" } });
  const sql = (s) => localD1(st, s); // in-process on the same state dir (scripts/local-d1.mjs), not a wrangler spawn per statement
  const refused = (s) => { try { sql(s); return false; } catch { return true; } };
  run(["d1", "migrations", "apply", "DB"]);
  sql(`INSERT INTO games (id, slug, name, repo, join_code, status, created_at, day) VALUES ('g1','one','One','a/c','ONE22222','playing','2026-01-01T00:00:00Z', 3)`);
  sql(`INSERT INTO players (id, game_id, email, display_name, color, turn_order, joined_at, x, y) VALUES ('p0','g1','a@x.test','Ada','teal',0,'2026-01-01T00:00:00Z',0,0), ('p1','g1','b@x.test','Bo','cobalt',1,'2026-01-01T00:00:00Z',1,0)`);
  sql(`INSERT INTO player_items (game_id, player_id, entry_id, count) VALUES ('g1','p0','I1',2)`);
  sql(`INSERT INTO item_moves (game_id, kind, player_id, from_player_id, entry_id, rule, day, grant_id, created_at) VALUES ('g1','grant','p0',NULL,'I1',708,1,'rule:start','t1'), ('g1','grant','p1',NULL,'I1',708,1,'rule:start','t1'), ('g1','give','p1','p0','I1',706,2,NULL,'t2')`);
  const moves = () => J(sql("SELECT id, game_id, kind, player_id, from_player_id, entry_id, rule, day, grant_id, created_at FROM item_moves ORDER BY id"));
  const before = moves(), held = J(sql("SELECT * FROM player_items ORDER BY player_id"));
  copyFileSync(pjoin(ROOT, "migrations", last), pjoin(cfgDir, "m", last));
  run(["d1", "migrations", "apply", "DB"]);

  check("every item move is unchanged, same ids, and holdings and foreign keys are intact", moves() === before && J(sql("SELECT * FROM player_items ORDER BY player_id")) === held && sql("PRAGMA foreign_key_check").length === 0, moves());
  check("both indexes of item_moves are back (the giver's day, the unique grant id)", sql("SELECT name FROM sqlite_master WHERE tbl_name = 'item_moves' AND name IN ('item_moves_giver_day','item_moves_grant_once')").length === 2);
  check("the unique grant id still holds: the same grant for the same player is refused", refused(`INSERT INTO item_moves (game_id, kind, player_id, entry_id, grant_id, created_at) VALUES ('g1','grant','p0','I1','rule:start','t3')`));
  check("a 'move' is accepted now, an unknown kind is still refused, and ids go on from the last one", !refused(`INSERT INTO item_moves (game_id, kind, player_id, from_player_id, entry_id, rule, day, created_at) VALUES ('g1','move','p1','p0','I2',518,3,'t4')`)
    && refused(`INSERT INTO item_moves (game_id, kind, player_id, entry_id, created_at) VALUES ('g1','steal','p1','I2','t5')`) && sql("SELECT MAX(id) AS m FROM item_moves")[0].m === 4);
  check("a move needs a player of the game (foreign key)", refused(`INSERT INTO item_moves (game_id, kind, player_id, entry_id, created_at) VALUES ('g1','move','nobody','I2','t6')`));

  const name = (n, by = "p0", e = "I2") => `INSERT INTO item_names (game_id, entry_id, name, named_by, day, created_at) VALUES ('g1','${e}','${n}','${by}',3,'t')`;
  check("an item is named once: a second name for the same item is refused, another item is fine", !refused(name("Grimoire")) && refused(name("Again")) && !refused(name("Other", "p1", "I3")));
  check("a name is 1 to 40 characters and by a player of the game", refused(name("", "p0", "I4")) && refused(name("x".repeat(41), "p0", "I4")) && !refused(name("x".repeat(40), "p0", "I4")) && refused(name("ok", "nobody", "I5")));

  const spell = (extra) => `INSERT INTO item_spells (game_id, entry_id, caster_id, name, text, effect, written_day, created_at${extra.cols ?? ""}) VALUES ('g1','I2','${extra.by ?? "p0"}','${extra.n ?? "Hex"}','${extra.t ?? "words"}','heal',3,'t'${extra.vals ?? ""})`;
  check("a caster has one waiting spell per item: a second is refused, another caster or item is fine", !refused(spell({})) && refused(spell({ n: "Again" })) && !refused(spell({ by: "p1" })));
  sql("UPDATE item_spells SET target_id = 'p1', cast_night = 3 WHERE caster_id = 'p0'");
  check("once cast, the caster may write another", !refused(spell({ n: "Next" })));
  check("a spell's name is 1 to 40 and its words 1 to 280 characters", refused(spell({ by: "p1", n: "" })) && refused(spell({ by: "p1", n: "x".repeat(41) })) && refused(spell({ by: "p1", t: "" })) && refused(spell({ by: "p1", t: "y".repeat(281) })));
  check("a spell's writer must be a player of the game", refused(spell({ by: "nobody" })));
  const kept = moves();
  sql("DROP TABLE item_spells; DROP TABLE item_names");
  check("the down for the two new tables leaves the item moves as they were", moves() === kept &&  sql("SELECT name FROM sqlite_master WHERE name IN ('item_spells','item_names')").length === 0);
} catch (e) {
  fail++; console.log("  FAIL  migration harness:", e?.message || e);
} finally {
  for (const d of [st, cfgDir]) { if (d.startsWith(tmpdir() + sep) && /promptocracy-/.test(d)) try { rmSync(d, { recursive: true, force: true }); } catch {} }
}
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
