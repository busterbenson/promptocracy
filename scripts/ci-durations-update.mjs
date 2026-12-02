// Keeps scripts/ci-durations.json current. Every CI shard uploads ci-result-*.json (its suites' wall seconds); this folds them in.
//   node scripts/ci-durations-update.mjs [--run <id> ...]    default: the latest successful daily run (the one that ran every suite)
// Each measured suite moves halfway to its new time (so one slow runner does not rewrite the file); suites that did not run keep their value.
// Run it from a checkout, then commit the file in a PR: durations only ever change planning, never a test's verdict.
import { readFileSync, writeFileSync, mkdtempSync, readdirSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { ROOT } from "./ci-tiers.mjs";

export function blend(file, results, alpha = 0.5, date = new Date().toISOString().slice(0, 10)) {
  const next = { meta: { ...file.meta, measured: date }, suites: { ...file.suites } };
  const seen = {};
  for (const r of results) for (const [s, sec] of Object.entries(r.seconds ?? {})) (seen[s] ||= []).push(sec);
  for (const [s, secs] of Object.entries(seen)) {
    const t = secs.reduce((x, y) => x + y, 0) / secs.length;
    const old = next.suites[s];
    next.suites[s] = Math.round((old === undefined ? t : old + alpha * (t - old)) * 10) / 10;
  }
  next.suites = Object.fromEntries(Object.entries(next.suites).sort((a, b) => b[1] - a[1]));
  return next;
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) {
  const a = process.argv.slice(2);
  let runs = a.flatMap((x, i) => (x === "--run" ? [a[i + 1]] : []));
  // A green daily run that skipped (main unchanged) is "success" with no artifacts: take the latest one that has timings.
  if (!runs.length) {
    const gh = (...args) => execFileSync("gh", args, { cwd: ROOT, encoding: "utf8" }).trim();
    const ids = gh("run", "list", "--workflow", "daily.yml", "--status", "success", "--limit", "10", "--json", "databaseId", "--jq", ".[].databaseId").split("\n").filter(Boolean);
    const has = (id) => Number(gh("api", `repos/{owner}/{repo}/actions/runs/${id}/artifacts`, "--jq", '[.artifacts[] | select(.name | startswith("ci-result-daily-"))] | length')) > 0;
    const id = ids.find(has);
    if (!id) { console.error("no successful daily run with timing artifacts in the last 10; pass --run <id>"); process.exit(1); }
    runs = [id];
  }
  const results = [];
  for (const id of runs) {
    const dir = mkdtempSync(tmpdir() + "/ci-durations-");
    execFileSync("gh", ["run", "download", id, "--pattern", "ci-result-*", "--dir", dir], { cwd: ROOT, stdio: "inherit" });
    const walk = (d) => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(`${d}/${e.name}`) : /^ci-result-.*\.json$/.test(e.name) ? [`${d}/${e.name}`] : []));
    for (const f of walk(dir)) results.push(JSON.parse(readFileSync(f, "utf8")));
  }
  const path = ROOT + "scripts/ci-durations.json";
  const next = blend(JSON.parse(readFileSync(path, "utf8")), results);
  writeFileSync(path, JSON.stringify(next, null, 1) + "\n");
  console.log(`updated ${path} from ${results.length} shard result(s) of run(s) ${runs.join(", ")}`);
}
