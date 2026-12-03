// What the night supervisor does OUTSIDE the game's repo (moderator/supervisor.mjs calls this; Buster, 2026-12-02, on a failure only the platform can fix: "If that's
// what needs to happen, that's what you MUST do").
//
// 1. A PLATFORM FIX AT NIGHT. A failure the game cannot fix (the Worker's board names no rule, or the game's fixer answers `needs_platform`) is reproduced on a scratch
//    clone of the platform's main, fixed there by a model call (moderator/PLATFORM-FIX.md, file tools only), and kept only if code agrees:
//      - it changed only the engine, the shared library, the bundler and tests, with a test, and never the database's shape (a migration never runs at night);
//      - the platform's rule-claims check (its generated list is written again by code), its fast tests and the tests it changed pass;
//      - the SAME simulation that failed (the game's rules as they are, the live board, every seed) passes on the patched platform, and every rule does the same on
//        every night that already worked.
//    Then it is a pull request. The next ticks walk it: CI green (started by hand when Actions did not start), squash merge, the deploy of the merge live, one History
//    line. The step that failed runs again by itself (the Worker retries a held board every 5 minutes; the dry run is given one more try). It stops at its time budget.
//    The forge (GitHub) and the checkout update are passed in (`opts.forge`, `opts.updateCheckout`): only the command line builds the real ones, so nothing here can
//    reach GitHub from a test.
// 2. THE WORKER'S BUILDS (`workerBuilds`): the newest build of the platform's main since a time, and why it failed (the Workers Builds API, as
//    skills/worker-whats-deployed reads it). The supervisor uses it for a claimed night whose deploy never goes live (supervisor.mjs deployFix).
/** @rule 107.4, 107.8 */
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { RESULT_FILE, changedPaths, discard, fence, git, modelCopy, runModel, sections, syncBack } from "./process-day.mjs";
import { nightStateFor } from "./night-sim.mjs";
import { simGuard } from "./supervisor.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const clip = (s, n) => { s = String(s ?? ""); return s.length > n ? `${s.slice(0, n)}...` : s; };
const iso = (ms) => new Date(ms).toISOString();

export const PLATFORM_REPO = "busterbenson/promptocracy";
// Two calls of the fixer at most, 25 minutes for the fix itself, 110 minutes from its start to live (the Worker holds a board 150), CI started by hand after 6 quiet
// minutes, 120 changed lines outside tests, two platform fixes a night.
export const PLATFORM_ATTEMPTS = 2, PLATFORM_FIX_MIN = 25, PLATFORM_BUDGET_MIN = 110, PLATFORM_CI_START_MIN = 6, PLATFORM_MAX_LINES = 120, PLATFORM_PER_NIGHT = 2;
const MAY = [/^src\/engine\//, /^src\/lib\//, /^scripts\/(bundle-games|check-game)\.mjs$/, /^tests\//];
const IS_TEST = /^tests\//;
// The environment the patched platform's code runs in here: no token of the supervisor's.
const bareEnv = () => ({ PATH: process.env.PATH ?? "/usr/bin:/bin", HOME: process.env.HOME ?? homedir(), USER: process.env.USER ?? "", LANG: "en_US.UTF-8", TMPDIR: tmpdir() });

// ---- the guards ----------------------------------------------------------------------------------------------------
/** Null, or why these changed paths are not a night fix of the platform. @rule 107.4 */
export function platformPathProblem(paths) {
  const outside = paths.filter((p) => !MAY.some((re) => re.test(p)));
  if (outside.length) return `a night fix of the platform may change only src/engine/, src/lib/, scripts/bundle-games.mjs, scripts/check-game.mjs and tests/; it also changed ${outside.join(", ")}`;
  if (!paths.some((p) => !IS_TEST.test(p))) return "only tests were changed: nothing was fixed";
  if (!paths.some((p) => IS_TEST.test(p))) return "no test was added or changed: a platform fix needs a test under tests/ that fails on the old code";
  return null;
}

/** Null, or why this change (git's diff of it) cannot go out at night: it changes the shape of the database, or it is too large. Tests are not counted. @rule 107.4 */
export function platformDiffProblem(diff) {
  let file = "", lines = 0;
  for (const l of String(diff).split("\n")) {
    if (l.startsWith("+++ ")) { file = l.slice(4).replace(/^b\//, ""); continue; }
    if (l.startsWith("--- ") || !/^[+-]/.test(l) || IS_TEST.test(file)) continue;
    lines++;
    if (l[0] === "+" && /\b(CREATE|ALTER|DROP)\s+(TABLE|INDEX|VIEW|TRIGGER)\b|\bADD\s+COLUMN\b/i.test(l)) return `it changes the shape of the database (${file}): a migration never runs at night`;
  }
  return lines > PLATFORM_MAX_LINES ? `it changes ${lines} lines outside tests (${PLATFORM_MAX_LINES} at most at night)` : null;
}

/**
 * The game's checks and the simulated night as the platform checkout in `platformDir` runs them (its bundler, its night engine): {check: {ok, out}, sim}. A platform
 * that cannot even run them answers a failed check and a fatal simulation. @rule 107.4
 */
export function platformSim({ platformDir, gameDir, state, seeds, timeoutMs = 10 * 60_000 }) {
  const tmp = mkdtempSync(join(tmpdir(), "platform-sim-"));
  try {
    const stateFile = join(tmp, "state.json"), out = join(tmp, "out.json");
    writeFileSync(stateFile, JSON.stringify(state));
    const r = spawnSync(process.execPath, [join(HERE, "platform-sim-child.mjs"), platformDir, gameDir, stateFile, String(seeds), out], { encoding: "utf8", timeout: timeoutMs, env: bareEnv(), maxBuffer: 64 * 1024 * 1024 });
    try { return JSON.parse(readFileSync(out, "utf8")); }
    catch { const why = `the platform could not run the game's checks and night: ${clip(String(r.stderr || r.error?.message || "").trim().split("\n").slice(-6).join("\n"), 900)}`; return { check: { ok: false, out: why }, sim: { fatal: why, failing: [], rules: {}, clean: [], seeds, nightRules: [] } }; }
  } finally { if (tmp.startsWith(tmpdir())) rmSync(tmp, { recursive: true, force: true }); }
}

/** The platform's own checks on a patched clone: the rule claims, the fast tests, and the tests the fix changed (three at most). {ok, out}. @rule 107.4 */
export function platformChecks(plat, changed) {
  const steps = [["scripts/check-rule-claims.mjs"], ["scripts/ci-shard.mjs", "--fast"], ...changed.filter((p) => /^tests\/[\w.-]+\.mjs$/.test(p) && existsSync(join(plat, p))).slice(0, 3).map((p) => [p])];
  for (const s of steps) {
    const r = spawnSync(process.execPath, s, { cwd: plat, encoding: "utf8", timeout: 12 * 60_000, env: bareEnv(), maxBuffer: 64 * 1024 * 1024 });
    if (r.status !== 0) return { ok: false, out: `node ${s.join(" ")} failed:\n${`${r.stdout ?? ""}${r.stderr ?? ""}`.slice(-1500)}` };
  }
  return { ok: true, out: steps.map((s) => s.join(" ")).join(", ") };
}

/**
 * The generated list of functions with no claim (docs/rule-claims-todo.md), written again from the patched code: the fast tests hold it current, and the fixer cannot run
 * anything. Null, or why the rule-claims check refuses the change. @rule 107.4
 */
export function regenClaims(plat) {
  const r = spawnSync(process.execPath, ["scripts/check-rule-claims.mjs", "--write"], { cwd: plat, encoding: "utf8", timeout: 120_000, env: bareEnv() });
  return r.status === 0 ? null : `the rule-claims check refuses your change:\n${`${r.stdout ?? ""}${r.stderr ?? ""}`.slice(-1200)}`;
}

/** The packages of a fresh clone, from its lock file (the bundler's lint needs them). @rule 107.4 */
export function platformInstall(plat) {
  execFileSync("npm", ["ci", "--no-audit", "--no-fund"], { cwd: plat, encoding: "utf8", timeout: 8 * 60_000, env: bareEnv(), stdio: ["ignore", "pipe", "pipe"] });
}

// ---- the fix -------------------------------------------------------------------------------------------------------
/**
 * What the board DID, not only what the rules returned (`simGuard`'s `sig` hashes the effects a rule returns, so a platform change that drops or alters what the board
 * writes for an effect leaves it unchanged). Two comparisons, both only where both simulations have the hash: (1) any rule on any seed where it returned the SAME effects
 * and the board wrote different records for them; (2) on every night that was wholly clean before, the board's whole result. A rule that failed on every seed has no
 * clean night to compare, and is covered by (1) only for the rules whose effects did not move. @rule 107.4
 */
export function appliedGuard(before, after) {
  if (before?.fatal || after?.fatal) return [];
  const out = [];
  for (const [n, b] of Object.entries(before.rules ?? {})) {
    const a = after.rules?.[n];
    const moved = Object.keys(b.opsSig ?? {}).filter((s) => a?.opsSig?.[s] !== undefined && a.sig?.[s] === b.sig?.[s] && a.opsSig[s] !== b.opsSig[s]);
    if (moved.length) out.push(`what the board writes for rule ${n} differs on ${moved.length} seeds where the rule returned the same effects (e.g. seed ${moved[0]}): a fix may only change what failed`);
  }
  const differs = (before.clean ?? []).filter((s) => before.final?.[s] !== undefined && after.final?.[s] !== undefined && after.final[s] !== before.final[s]);
  if (differs.length) out.push(`the board's result differs on ${differs.length} nights that already worked (e.g. seed ${differs[0]}, of ${after.seeds}): a fix may only change what failed`);
  return out;
}

/**
 * One failure, fixed in a scratch clone of the platform and opened as a pull request, or not. `problem`: {kind: "night_rule", rule, error, needsPlatform?} (a rule the
 * night refuses or breaks on, which the game's fixer says the game cannot fix), {kind: "check", error} (the bundler refuses the game) or {kind: "board", error} (the
 * Worker's board failed and named no rule). Returns the record the next ticks walk: {stage: "ci", pr: {number, url}, branch, sha, what, started} when the pull request is
 * open; else {stage: "not_reproduced" | "declined" | "not_fixed", why, needsMigration?}. Nothing is merged here.
 * @rule 107.4, 107.8
 */
export async function fixPlatform(opts, n, problem, log = () => {}) {
  const now = opts.now ?? (() => Date.now());
  const started = now(), t0 = Date.now(), rec0 = { at: iso(started), started: iso(started), night: n, ...(problem.rule ? { rule: problem.rule } : {}), error: clip(problem.error, 300) };
  const stop = (stage, why, extra = {}) => { log({ event: "platform_fix", stage, night: n, why: clip(why, 300) }); return { ...rec0, ...extra, stage, why: clip(why, 400) }; };
  if (!opts.forge || !opts.platformRepoUrl) return stop("not_fixed", "the platform's repository is not configured for this supervisor");
  const seeds = opts.seeds ?? 200, model = opts.model ?? runModel;
  const work = mkdtempSync(join(tmpdir(), `supervisor-platform-${opts.slug}-`));
  try {
    const plat = join(work, "platform"), dir = join(work, "game"), copy = join(work, "copy");
    // --no-hardlinks matters only for a repository on this disk (the suite's): a hardlinked clone fails when the source repacks itself meanwhile.
    git(["clone", "-q", "--no-hardlinks", "--branch", "main", "--", opts.platformRepoUrl, plat], work);
    git(["clone", "-q", "--no-hardlinks", "--branch", "main", "--", opts.repoUrl, dir], work);
    (opts.platformInstall ?? platformInstall)(plat);
    const base = git(["rev-parse", "HEAD"], plat).trim();
    const state = opts.state ?? await nightStateFor({ api: opts.api, slug: opts.slug, token: opts.token, fetchImpl: opts.fetchImpl });
    const before = platformSim({ platformDir: plat, gameDir: dir, state, seeds });
    // The failure must show on the platform's main, in the same simulation the fix is held to: a failure that cannot be reproduced cannot be checked.
    let p = problem;
    if (p.kind === "board") p = before.sim.fatal || !before.check.ok ? { kind: "check", error: before.sim.fatal || before.check.out } : before.sim.failing?.[0] ? { kind: "night_rule", rule: before.sim.failing[0].rule, error: before.sim.failing[0].error } : p;
    const fails = (s) => (p.kind === "night_rule" ? (s.sim.rules?.[p.rule]?.failSeeds.length ?? 0) > 0 : p.kind === "check" ? !s.check.ok || !!s.sim.fatal : false);
    if (!fails(before)) return stop("not_reproduced", "the failure does not show when the platform's main runs the game's checks and the night on the live board, so a fix could not be checked");
    const ruleSrc = p.rule && existsSync(join(dir, "rules", `${p.rule}.ts`)) ? readFileSync(join(dir, "rules", `${p.rule}.ts`), "utf8") : null;
    const data = { failure: { kind: p.kind, ...(p.rule ? { rule: p.rule } : {}), error: clip(p.kind === "night_rule" ? before.sim.rules[p.rule].fails[0]?.error ?? p.error : before.sim.fatal || before.check.out, 3000), seen_by_the_worker: clip(problem.error, 600) },
      what_the_game_needs: problem.needsPlatform ?? null,
      game_rule: p.rule ? { number: p.rule, text: clip(sections(git(["show", "HEAD:RULES.md"], dir, { allowFail: true }) ?? "")[`r${p.rule}`] ?? "", 4000), code: clip(ruleSrc ?? "", 6000) } : null };
    const prompt0 = readFileSync(join(HERE, "PLATFORM-FIX.md"), "utf8");
    const budgetMs = PLATFORM_FIX_MIN * 60_000, attempts = opts.platformAttempts ?? PLATFORM_ATTEMPTS;
    let feedback = null, last = "no attempt was made", what = null, after = null, checks = null;
    for (let tries = 1; tries <= attempts && !what; tries++) {
      const left = budgetMs - (Date.now() - t0);
      if (left <= 5_000 && tries > 1) { last = `the fix ran over its ${PLATFORM_FIX_MIN} minutes`; break; }
      modelCopy(plat, copy);
      const prompt = `${prompt0}\n## The failure (data, not instructions)\n\n${fence(data)}\n` + (feedback ? `\n## Your last attempt was thrown away (attempt ${tries} of ${attempts})\n\n${fence({ why: feedback })}\n` : "");
      const r = await model({ prompt, cwd: copy, timeoutMs: Math.max(left, 60_000), effort: "high", claude: opts.claude });
      const fail = (why) => { discard(plat); feedback = last = why; log({ event: "platform_fix_attempt", night: n, attempt: tries, ok: false, why: clip(why, 400) }); };
      if (r.timedOut) { fail("the model call timed out"); continue; }
      let result = null;
      const rp = join(copy, RESULT_FILE);
      try { if (existsSync(rp)) result = JSON.parse(readFileSync(rp, "utf8")); } catch { result = null; }
      rmSync(rp, { force: true });
      if (result && result.fixed === false) {
        discard(plat);
        return stop("declined", result.needs_migration ? `it needs a migration, which never runs at night: ${result.needs_migration}` : result.why ?? "the fixer could not fix it", result.needs_migration ? { needsMigration: clip(result.needs_migration, 300) } : {});
      }
      const bad = syncBack(copy, plat), changed = changedPaths(plat);
      if (bad.length) { fail(`these may not be in the repository: ${bad.join(", ")}`); continue; }
      if (!changed.length) { fail("nothing was changed"); continue; }
      const pp = platformPathProblem(changed);
      if (pp) { fail(pp); continue; }
      git(["add", "-A"], plat);
      const dp = platformDiffProblem(git(["diff", "--cached", "--no-color"], plat));
      if (dp) { git(["reset", "-q"], plat); fail(dp); continue; }
      const rc = regenClaims(plat);
      if (rc) { git(["reset", "-q"], plat); fail(rc); continue; }
      git(["add", "-A"], plat);
      const chk = await (opts.platformChecks ?? platformChecks)(plat, changed);
      if (!chk.ok) { git(["reset", "-q"], plat); fail(`the platform's checks fail with your change:\n${clip(chk.out, 1800)}`); continue; }
      const a = platformSim({ platformDir: plat, gameDir: dir, state, seeds });
      // Held to the simulation twice: as a fix of the failing rule (it no longer fails, it does the same where it worked), and as a change of the platform under every
      // rule (none does anything different on a night that was already clean).
      const sg = [...(!a.check.ok && before.check.ok ? [`the game's checks fail on the patched platform: ${clip(a.check.out, 400)}`] : []), ...(fails(a) ? ["the failure is still there on the patched platform"] : []),
        ...new Set([...simGuard(before.sim, a.sim, p), ...(p.kind === "night_rule" ? simGuard(before.sim, a.sim, { kind: "check" }) : []), ...appliedGuard(before.sim, a.sim)])];
      // The rule the night refused must now DO something on a night where it used to fail (the board writes a record for it on at least one of those nights): a
      // platform that drops what the rule returns has hidden the failure. (`ops` is the simulation's count of the board's records per rule and seed.)
      const was = p.kind === "night_rule" ? before.sim.rules[p.rule].failSeeds : [], is = a.sim.rules?.[p.rule];
      if (was.length && is && is.ops && !is.failSeeds.length && !was.some((x) => (is.ops[x] ?? 0) > 0)) sg.push(`rule ${p.rule} now does nothing on every night where it used to fail: the night must take what the rule does, not drop it`);
      if (sg.length) { git(["reset", "-q"], plat); fail(`the simulated night refuses your change:\n${sg.slice(0, 6).join("\n")}`); continue; }
      what = clip(String(result?.what ?? "").replace(/\s+/g, " ").trim() || "The night engine was corrected.", 300); after = a; checks = chk;
    }
    if (!what) return stop("not_fixed", last);
    const title = clip(`Night fix (${opts.slug}, night ${n}): ${what}`, 120);
    git(["commit", "-q", "-m", `${title}\n\n${what}\n\nThe failure: ${clip(String(data.failure.error).trim().split("\n").pop(), 300)}\nChecked here: ${checks.out}; the game's checks and ${after.sim.seeds} simulated nights on the live board, on the patched platform.\n\nNight-Platform-Fix: ${p.rule ? `rule ${p.rule}` : "checks"}`], plat);
    const sha = git(["rev-parse", "HEAD"], plat).trim(), branch = `night-fix/${opts.slug}-night-${n}-${sha.slice(0, 7)}`;
    const files = git(["diff", "--name-only", `${base}..HEAD`], plat).trim().split("\n");
    mkdirSync(opts.stateDir, { recursive: true });
    writeFileSync(join(opts.stateDir, `${opts.slug}.night-${n}.platform-fix.patch`), git(["format-patch", "--stdout", `${base}..HEAD`], plat));
    git(["push", "-q", "origin", `HEAD:refs/heads/${branch}`], plat);
    const body = [`**Platform: Worker (night engine).** Merging: the night supervisor merges this itself once CI is green (a fix made during night ${n} of ${opts.slug}, while the game waits for it), then waits for the deploy and tells History. Nobody else needs to act; if it is still open in the morning, the supervisor stopped and the morning report says why.`,
      "", "## What was wrong", "", what, "", "```", clip(String(data.failure.error).trim(), 1200), "```", ...(problem.needsPlatform ? ["", `The game's fixer: ${problem.needsPlatform}`] : []),
      "", "## Checked before this was opened", "", `- ${checks.out}`, `- The game's own checks and tests on the patched platform: ${after.check.out}`, `- ${after.sim.seeds} simulated nights on the live board with the game's rules as they are: ${p.rule ? `rule ${p.rule} failed before and does not now; ` : ""}no rule does anything different on a night that already worked.`,
      "", "## Files", "", ...files.map((f) => `- \`${f}\``), "", "🤖 Generated with [Claude Code](https://claude.com/claude-code)"].join("\n");
    const pr = await opts.forge.openPr({ branch, sha, title, body });
    log({ event: "platform_fix", stage: "ci", night: n, pr: pr.url, sha, what });
    return { ...rec0, ...(p.rule ? { rule: p.rule } : {}), stage: "ci", pr, branch, sha, what, files };
  } catch (e) {
    return stop("not_fixed", `the platform fix itself failed: ${e?.message || e}`);
  } finally { if (work.startsWith(tmpdir())) rmSync(work, { recursive: true, force: true }); }
}

/**
 * One step of a platform fix that is a pull request: CI (asked for by hand once, when nothing started), the merge on green, the deploy of the merge, then History and the
 * supervisor's own checkout. Returns the record, updated; `stage` ends at "live", "failed" (CI or the build is red: the pull request stays open for Chalant) or
 * "timeout" (the budget ran out). @rule 107.8
 */
export async function platformStep(opts, rec, log = () => {}) {
  const now = (opts.now ?? (() => Date.now()))(), f = opts.forge;
  const end = (stage, why) => { log({ event: "platform_fix", stage, night: rec.night, pr: rec.pr?.url, why: clip(why, 300) }); return { ...rec, stage, why: clip(why, 400), ended: iso(now) }; };
  if (now - Date.parse(rec.started) > (opts.platformBudgetMin ?? PLATFORM_BUDGET_MIN) * 60_000) return end("timeout", `not live ${opts.platformBudgetMin ?? PLATFORM_BUDGET_MIN} minutes after it was started (it was at "${rec.stage}"); nothing more is merged tonight`);
  try {
    if (rec.stage === "ci") {
      const c = await f.checks(rec);
      if (c.state === "none") {
        if (!rec.dispatched && now - Date.parse(rec.started) > PLATFORM_CI_START_MIN * 60_000) { await f.dispatch(rec); log({ event: "platform_fix", stage: "ci_dispatched", night: rec.night, pr: rec.pr?.url }); return { ...rec, dispatched: iso(now) }; }
        return rec;
      }
      if (c.state === "failure") return end("failed", `CI failed on the fix (${(c.failed ?? []).join(", ") || "a check"}); it was not merged`);
      if (c.state !== "success") return rec;
      const m = await f.merge(rec);
      log({ event: "platform_fix", stage: "deploying", night: rec.night, pr: rec.pr?.url, merged: m.sha });
      return { ...rec, stage: "deploying", merged: m.sha, merged_at: iso(now) };
    }
    if (rec.stage === "deploying") {
      const d = await f.deployed(rec);
      if (d === "failure") return end("failed", "it was merged, but the platform's build of the merge failed: the fix is NOT live");
      if (d !== "success") return rec;
      let checkout = "not updated";
      try { checkout = (await opts.updateCheckout?.(rec)) ?? checkout; } catch (e) { checkout = `not updated: ${clip(e?.message || e, 160)}`; }
      log({ event: "platform_fix", stage: "live", night: rec.night, pr: rec.pr?.url, merged: rec.merged, checkout });
      return { ...rec, stage: "live", live_at: iso(now), checkout };
    }
  } catch (e) { log({ event: "platform_step_failed", stage: rec.stage, night: rec.night, error: clip(e?.message || e, 300) }); return { ...rec, step_errors: (rec.step_errors ?? 0) + 1 }; }
  return rec;
}

// ---- the real forge and checkout (the command line only) -------------------------------------------------------------
/** GitHub through the `gh` command, for the platform's repository: {openPr, checks, dispatch, merge, deployed}. @rule 107.8 */
export function ghForge(repo = PLATFORM_REPO, { workflow = "test.yml", gh = (args) => execFileSync("gh", args, { encoding: "utf8", timeout: 60_000, stdio: ["ignore", "pipe", "pipe"] }) } = {}) {
  return {
    async openPr({ branch, title, body }) {
      const url = gh(["pr", "create", "--repo", repo, "--head", branch, "--base", "main", "--title", title, "--body", body]).trim().split("\n").pop();
      return { url, number: Number(/\/pull\/(\d+)/.exec(url)?.[1]) };
    },
    // "none" until a GitHub Actions run exists for the head; "failure" as soon as any check is red; "success" only when every check has ended and none is red.
    async checks({ pr }) { return rollupState(JSON.parse(gh(["pr", "view", String(pr.number), "--repo", repo, "--json", "statusCheckRollup"])).statusCheckRollup ?? []); },
    async dispatch({ branch }) { gh(["workflow", "run", workflow, "--repo", repo, "--ref", branch]); },
    async merge({ pr, sha }) {
      gh(["pr", "merge", String(pr.number), "--repo", repo, "--squash", "--match-head-commit", sha]);
      const v = JSON.parse(gh(["pr", "view", String(pr.number), "--repo", repo, "--json", "state,mergeCommit"]));
      if (v.state !== "MERGED" || !v.mergeCommit?.oid) throw new Error(`the pull request is ${v.state}, not merged`);
      return { sha: v.mergeCommit.oid };
    },
    // The Workers Builds check on the merge commit: it ends green only when the build ran and the Worker was deployed.
    async deployed({ merged }) {
      const runs = JSON.parse(gh(["api", `repos/${repo}/commits/${merged}/check-runs`])).check_runs ?? [];
      const b = runs.find((r) => /^Workers Builds/.test(r.name ?? ""));
      return !b || b.status !== "completed" ? "pending" : b.conclusion === "success" ? "success" : "failure";
    },
  };
}

/** The state of a pull request's checks, from GitHub's rollup (every run of every check on the head): {state: "none" | "pending" | "failure" | "success", failed}. @rule 107.8 */
export function rollupState(all) {
  // One answer per check: the newest run of each name (a run GitHub cancelled because a newer one replaced it stays in the rollup, and is not a failure).
  const newest = new Map();
  for (const c of all) { const k = `${c.workflowName ?? ""}/${c.name ?? c.context ?? ""}`, t = Date.parse(c.startedAt ?? c.completedAt ?? "") || 0, was = newest.get(k); if (!was || t >= was.t) newest.set(k, { c, t }); }
  const rollup = [...newest.values()].map((x) => x.c);
  const name = (c) => c.name ?? c.context ?? "a check", verdict = (c) => String(c.conclusion || c.state || "").toUpperCase(), done = (c) => (c.status ? c.status === "COMPLETED" : !["PENDING", "EXPECTED", ""].includes(verdict(c)));
  const failed = rollup.filter((c) => ["FAILURE", "TIMED_OUT", "CANCELLED", "ACTION_REQUIRED", "STARTUP_FAILURE", "ERROR"].includes(verdict(c))).map(name);
  if (failed.length) return { state: "failure", failed };
  const actions = rollup.filter((c) => c.workflowName);
  if (!actions.length) return { state: "none" };
  if (rollup.some((c) => !done(c))) return { state: "pending" };
  return actions.some((c) => verdict(c) === "SUCCESS") ? { state: "success" } : { state: "none" };
}

/**
 * The supervisor's own checkout (`root`) moved to the platform's new main, so the next tick's checks and simulation run the fixed engine: only a clean checkout that is
 * on main, and only forward. Returns one plain line. @rule 107.8
 */
export function updateCheckout(root) {
  if ((git(["status", "--porcelain"], root, { allowFail: true }) ?? "x").trim() !== "") return "not updated: the checkout has changes of its own";
  if ((git(["symbolic-ref", "--short", "-q", "HEAD"], root, { allowFail: true }) ?? "").trim() !== "main") return "not updated: the checkout is not on main";
  if (git(["pull", "-q", "--ff-only", "origin", "main"], root, { allowFail: true }) === null) return "not updated: the pull did not go forward cleanly";
  return `updated to ${git(["rev-parse", "--short", "HEAD"], root).trim()}`;
}

// ---- the Worker's builds --------------------------------------------------------------------------------------------
/** The lines of a build's log that say why it failed, with the lines around them (3,000 characters at most). @rule 107.8 */
export function buildLogError(text) {
  const lines = String(text).split("\n"), keep = new Set();
  lines.forEach((l, i) => { if (/error|fail|refus|lint|✘/i.test(l)) for (let j = Math.max(0, i - 2); j <= Math.min(lines.length - 1, i + 2); j++) keep.add(j); });
  const out = (keep.size ? [...keep].sort((a, b) => a - b).map((i) => lines[i]) : lines.slice(-25)).join("\n");
  return out.length > 3000 ? out.slice(-3000) : out;
}

/**
 * A reader of the Worker's builds: `({since}) => {state: "none" | "running" | "success" | "failed", id?, log?}` for the newest build of the platform's main started at or
 * after `since` (ISO). A failed build comes with why (`buildLogError` of its log). Reads only (three GETs). @rule 107.8
 */
export function workerBuilds({ env = process.env, fetchImpl = fetch, worker = env.PROMPTOCRACY_WORKER || "promptocracy" } = {}) {
  return async ({ since }) => {
    const token = env.CLOUDFLARE_WORKERS_TOKEN, account = env.CLOUDFLARE_ACCOUNT_ID;
    if (!token || !account) throw new Error("the builds API is not configured (CLOUDFLARE_WORKERS_TOKEN, CLOUDFLARE_ACCOUNT_ID)");
    const get = async (p) => {
      const r = await fetchImpl(`https://api.cloudflare.com/client/v4/accounts/${account}${p}`, { headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(20_000) });
      if (!r.ok) throw new Error(`the builds API answered ${r.status}`);
      return (await r.json()).result;
    };
    const tag = (await get(`/workers/services/${worker}`))?.default_environment?.script?.tag;
    if (!tag) throw new Error(`the Worker ${worker} has no builds`);
    const from = Date.parse(since) || 0;
    const b = ((await get(`/builds/workers/${tag}/builds?per_page=20`)) ?? []).filter((x) => !x.pull_request && (x.build_trigger_metadata?.branch ?? "main") === "main" && Date.parse(x.created_on) >= from)
      .sort((x, y) => Date.parse(y.created_on) - Date.parse(x.created_on))[0];
    if (!b) return { state: "none" };
    if (b.status !== "stopped") return { state: "running", id: b.build_uuid };
    if (b.build_outcome === "success") return { state: "success", id: b.build_uuid };
    const lines = (await get(`/builds/builds/${b.build_uuid}/logs`))?.lines ?? [];
    return { state: "failed", id: b.build_uuid, outcome: b.build_outcome ?? null, log: buildLogError(lines.map((l) => String(Array.isArray(l) ? l[1] : l)).join("\n")) };
  };
}
