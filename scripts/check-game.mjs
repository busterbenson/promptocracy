// Run by scripts/bundle-games.mjs in a CHILD process with a scrubbed environment (no tokens, no secrets), because it
// imports the game's own modules and that is code the build must not run with the deploy token in reach.
//   node scripts/check-game.mjs <game dir> [--before-day-1]
// Prints one JSON line: {problems: [...]}. Checks that the modules load, that each file is named for the rule it
// implements, that the hooks assemble (exactly one spawn rule ...), and that RULES.md, settings.json and the modules agree.
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { assembleRules, checkRulebook } from "../src/engine/testing.js";
import { checkModuleEffects } from "../src/engine/effects-check.js";
import { buildRegistry, readCatalog } from "../src/lib/catalog.js";

const dir = process.argv[2];
const beforeDayOne = process.argv.includes("--before-day-1");   // a game with no night processed yet: its clauses have no gaps (rule 109.1)
const rulesDir = join(dir, "rules");
const problems = [];
const mods = [];
const exported = [];
let effects = { calls: 0, skipped: [] };
try {
  const rulesMd = readFileSync(join(dir, "RULES.md"), "utf8");
  const settings = JSON.parse(readFileSync(join(dir, "settings.json"), "utf8"));
  const files = readdirSync(rulesDir).filter((f) => /^\d+\.ts$/.test(f)).sort();
  for (const f of files) {
    const ns = await import(pathToFileURL(join(rulesDir, f)).href);
    const mod = ns.default;
    // What a module exports beside its rule: the attributes it defines (703.1), and rule 704's list of what each kind needs (704.1).
    if (ns.attributes !== undefined || ns.required !== undefined) {
      try { exported.push(JSON.parse(JSON.stringify({ rule: Number(f.slice(0, -3)), attributes: ns.attributes, required: ns.required }))); }
      catch { problems.push(`rules/${f}: attributes and required must be plain data (lists, objects, strings, numbers)`); }
    }
    if (!mod || mod.rule !== Number(f.slice(0, -3))) problems.push(`rules/${f} must default-export defineRule({ rule: ${Number(f.slice(0, -3))}, ... })`);
    else mods.push(mod);
  }
  problems.push(...checkRulebook({ rulesMd, settings, moduleRules: mods.map((m) => m.rule), beforeDayOne }));
  let assembled = false;
  try { assembleRules(mods, { label: "rules" }); assembled = true; } catch (e) { problems.push(...(e.problems ?? [String(e.message)])); }
  // What the effect hooks return must be well formed (rule 107.4): the engine refuses a malformed effect only when the hook runs, at night. Run each hook on fixture
  // boards holding the game's own catalog and put what it returns through the engine's validators. A hook that throws on a fixture is skipped, not failed.
  if (assembled) {
    let catalog = [];
    try { catalog = JSON.parse(readFileSync(join(dir, "catalog.json"), "utf8")); } catch { /* a game with no catalog.json has no entries; a bad one fails in the bundler */ }
    // The deployed engine sees the catalog as readCatalog normalizes it (typed attrs coerced, flavor keys the modules define promoted into attrs),
    // so the fixtures get the same entries. An invalid catalog fails in the bundler; the raw list is kept here so the effect check still runs.
    const built = buildRegistry(exported);
    if (!("errors" in built)) { const read = readCatalog(catalog, built); if (!("errors" in read)) catalog = read.entries; }
    const r = checkModuleEffects(mods, { catalog, settings });
    problems.push(...r.problems);
    effects = { calls: r.calls, skipped: r.skipped };
  }
} catch (e) {
  problems.push(`could not load the game: ${e.message}`);
}
const hooks = Object.fromEntries(mods.map((m) => [m.rule, Object.keys(m).filter((k) => k !== "rule")]));
console.log(JSON.stringify({ problems, hooks, exported, effects }));
