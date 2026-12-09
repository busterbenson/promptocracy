// Runs part of `npm test` so CI can split the suite across machines. The tiers and their time limits are in scripts/ci-tiers.mjs.
//   node scripts/ci-shard.mjs --tier <pr|main|daily> --shard <i> [--changed-from <ref>] [--t0 <epoch s>]
//        the i-th shard of a tier's plan (suites chosen and packed from measured durations). On pr and main a shard enforces its own
//        deadline: a suite that would not finish in time is skipped, and one still running at the deadline is stopped, and both are
//        reported as DEMOTED (exit 0): too slow is a placement decision, never a red PR. On daily a stopped suite is a failure.
//   node scripts/ci-shard.mjs <i> <n>   the i-th of n shards of the whole chain, balanced by measured duration (local use)
//   node scripts/ci-shard.mjs --fast [--t0 <epoch s>]   the fast tier: the rule-claims and ticket-state checks, design, engine and the tier planner (no server, no browser); with --t0 it keeps the PR deadline too
//   add --list to print what would run, and run nothing
// CI_RESULT_FILE=<path> writes {tier, shard, passed, failed, demoted, seconds:{suite:s}} for the artifact the daily run and ci-durations-update.mjs read.
import { readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { ROOT, TIERS, DEADLINE_MARGIN_S, plan, lpt, readChain, readDurations, changedFiles, DEFAULT_SUITE_S } from "./ci-tiers.mjs";

const FAST = ["scripts/check-rule-claims.mjs", "scripts/check-test-scratch.mjs", "tests/scratch-test.mjs", "scripts/check-ticket-states.mjs", "scripts/lint-copy.mjs", "tests/lint-copy.mjs", "tests/design.mjs", "tests/engine.mjs", "tests/board-depth.mjs", "tests/ci-tiers.mjs"];
// One cheap section of a suite that is otherwise too slow for the fast tier (moderator/test.mjs takes minutes; its units take a fraction of a second).
// Only --fast runs it; the full chain still runs the whole file once.
const FAST_SECTIONS = ["moderator/test.mjs --only units"];
const argv = process.argv.slice(2);
const list = argv.includes("--list");
const val = (f) => { const i = argv.indexOf(f); return i >= 0 ? argv[i + 1] : undefined; };
const chain = readChain();

let picked, tier = val("--tier"), shardIx = null, deadline = Infinity, strict = false, demoted = [];
if (argv.includes("--fast")) {
  picked = [...chain.filter((c) => FAST.includes(c)), ...FAST_SECTIONS];
  // In CI (--t0 given) the fast job is held to the PR budget like a shard: a slow fast suite is skipped or stopped, never a red PR.
  if (val("--t0")) deadline = Number(val("--t0")) + TIERS.pr.budgetS - DEADLINE_MARGIN_S;
}
else if (tier) {
  if (!TIERS[tier]) { console.error("usage: ci-shard.mjs --tier <pr|main|daily> --shard <i>"); process.exit(2); }
  shardIx = Number(val("--shard"));
  if (!(shardIx >= 0 && shardIx < TIERS[tier].shards)) { console.error(`--shard must be 0..${TIERS[tier].shards - 1} for ${tier}`); process.exit(2); }
  const changed = val("--changed-from") ? changedFiles(val("--changed-from")) : [];
  const p = plan(tier, { changed });
  for (const w of p.warnings) console.log(`::warning::${w}`);
  console.log(`${tier} tier: ${p.picked.length} suites over ${p.shards.length} shards, predicted wall ${(p.wallS / 60).toFixed(1)} min; shard ${shardIx + 1}: ~${p.shards[shardIx].load}s`);
  picked = p.shards[shardIx].suites;
  strict = tier === "daily";
  const t0 = Number(val("--t0")) || Date.now() / 1000;
  // The wall limit is T.timeoutMin from the job's start; plan() leaves a minute under it, and the deadline sits DEADLINE_MARGIN_S inside the budget.
  if (!strict) deadline = t0 + TIERS[tier].budgetS - DEADLINE_MARGIN_S;
  demoted = p.demoted.map((d) => d.suite);
} else {
  const [i, n] = argv.filter((a) => !a.startsWith("--")).map(Number);
  if (!(n >= 1 && i >= 0 && i < n)) { console.error("usage: ci-shard.mjs --tier <t> --shard <i> | <i> <n> | --fast"); process.exit(2); }
  const dur = readDurations().suites; const d = (s) => dur[s] ?? DEFAULT_SUITE_S;
  const bins = lpt(chain, n, d);
  picked = chain.filter((c) => bins[i].suites.includes(c)); // run in the chain's own order
  console.log(`shard ${i + 1} of ${n}: ~${(bins[i].load / 60).toFixed(1)} min`);
}
if (list) { for (const c of picked) console.log(c); process.exit(0); }

const durations = readDurations().suites;
const result = { tier: tier ?? null, shard: shardIx, passed: [], failed: [], demoted: [...demoted], planDemoted: [...demoted], seconds: {} };
const now = () => Date.now() / 1000;
let started = 0; // suites actually spawned
for (const c of picked) {
  const [file, ...rest] = c.split(/\s+/);
  const expect = durations[c] ?? DEFAULT_SUITE_S;
  if (now() + expect > deadline) { console.log(`\n=== ${c}\nDEMOTED: ~${expect}s would run past this shard's deadline; the daily run covers it`); result.demoted.push(c); continue; }
  console.log(`\n=== ${c}`);
  started++;
  const t = now();
  const r = spawnSync("node", [file, ...rest], { cwd: ROOT, stdio: "inherit", env: process.env, timeout: Number.isFinite(deadline) ? Math.max(1000, Math.round((deadline - t) * 1000)) : undefined, killSignal: "SIGKILL" });
  const s = now() - t;
  if (r.error?.code === "ETIMEDOUT") { console.log(`\nDEMOTED: ${c} was still running at the shard deadline (${s.toFixed(0)}s, measured ${expect}s)`); result.demoted.push(c); continue; }
  console.log(`[time] ${c} ${s.toFixed(1)}s`);
  if (r.status === 0) { result.passed.push(c); result.seconds[c] = Math.round(s * 10) / 10; } else result.failed.push(c);
}
if (process.env.CI_RESULT_FILE) writeFileSync(process.env.CI_RESULT_FILE, JSON.stringify(result, null, 1));
if (result.demoted.length) console.log(`\nDEMOTED to the daily run (not failures): ${result.demoted.join(", ")}`);
// A shard that had suites and started none of them (setup ate the whole budget) tested nothing: that is an infrastructure fault, not a slow test.
// One that started a suite and had to stop it is a slow test, and stays green.
if (picked.length && !started) { console.log("\nFAILED: no suite could start before this shard's deadline (checkout or install took too long); nothing was tested"); process.exit(1); }
if (result.failed.length) { console.log(`\nFAILED: ${result.failed.join(", ")}`); process.exit(1); }
console.log(`\nall ${result.passed.length} passed`);
