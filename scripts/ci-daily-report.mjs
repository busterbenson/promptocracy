// Folds the daily run's per-shard results (ci-result-*.json, written by ci-shard.mjs via CI_RESULT_FILE) into one verdict and an issue body.
//   node scripts/ci-daily-report.mjs <dir> [--run-url <url>] [--body <file>]    prints `red=true|false` and `failed=<suites>`; --body writes the issue text
// A shard with no result file counts as red: it crashed, was cancelled or hit the job timeout before it could write one.
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { TIERS } from "./ci-tiers.mjs";

export function summarize(results, expectedShards = TIERS.daily.shards) {
  const seen = new Set(results.map((r) => r.shard));
  const missing = [...Array(expectedShards).keys()].filter((i) => !seen.has(i));
  const failed = results.flatMap((r) => r.failed.map((s) => ({ suite: s, shard: r.shard })));
  // The daily tier is the last place a suite can run: one the plan could not fit even here (it is over ~68 minutes alone) never runs anywhere.
  const unrun = [...new Set(results.flatMap((r) => r.planDemoted ?? []))];
  return { red: failed.length > 0 || missing.length > 0 || unrun.length > 0, failed, missing, unrun, passed: results.reduce((n, r) => n + r.passed.length, 0) };
}

export function issueBody(s, runUrl) {
  const lines = [`The daily full run is red: ${runUrl || "(run link unavailable)"}`, ""];
  if (s.failed.length) lines.push("Failing suites:", ...s.failed.map((f) => `- \`${f.suite}\` (shard ${f.shard})`), "");
  if (s.missing.length) lines.push(`Shards with no result (crashed, cancelled or timed out): ${s.missing.join(", ")}. Open the run for their logs.`, "");
  if (s.unrun.length) lines.push(`Suites too slow even for the daily tier, so they ran nowhere (split them or raise the tier): ${s.unrun.map((x) => `\`${x}\``).join(", ")}`, "");
  lines.push(`${s.passed} suites passed. This issue is updated by the next red run and closed by the next green one.`);
  return lines.join("\n");
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) {
  const a = process.argv.slice(2); const val = (f) => { const i = a.indexOf(f); return i >= 0 ? a[i + 1] : undefined; };
  let files = []; try { files = readdirSync(a[0]).filter((f) => /^ci-result-.*\.json$/.test(f)); } catch { /* no artifacts at all: every shard is missing */ }
  const s = summarize(files.map((f) => JSON.parse(readFileSync(`${a[0]}/${f}`, "utf8"))));
  if (val("--body")) writeFileSync(val("--body"), issueBody(s, val("--run-url")));
  console.log(`red=${s.red}`); console.log(`failed=${s.failed.map((f) => f.suite).join(",")}`);
}
