#!/usr/bin/env node
// The night supervisor (Buster, 2026-12-02: "Nothing should ever crash the night's run. Crashes should be caught and fixed on the spot and re-run until
// successful. There should be checks and balances for catching this and re-starting the night. You should know when this happens, not wait for me to ask you.").
// The moderator (process-day.mjs) does the night's steps. This owns the night's OUTCOME: it checks each step by what came of it and, when one fails, finds why,
// fixes the game's rule code or data (a model call with moderator/FIX.md, behind code guards), and lets the step run again.
//
// It is a TICK, not a daemon: launchd starts `supervisor.mjs --slug <game> --tick` every 5 minutes and the moderator's run.sh starts one more when it ends, so a
// tick that dies is replaced by the next and nothing has to stay up. A tick takes the lock, reads the site and the clock, does what is due, logs one line, exits:
//   the evening before (21:00 to 23:25, the game's time)  the DRY RUN: the moderator's own start (run.sh -> process-day.mjs --dry-run, the entry launchd runs at midnight),
//                                                         the bundler's checks, the game's tests, the rule history, and the coming night simulated on the
//                                                         live board over many seeds (moderator/night-sim.mjs); every problem goes to the fix loop
//   while the night is locked                              the moderator's run is alive (else it is started again); a board that fails names its rule: fix, publish,
//                                                         and the Worker's own 5-minute retry runs the whole board again on the fixed rules
//   once the day has closed                                VERIFY each proposal and ticket of the night: applied, live, wired, fires; CARRY what the night left for time
//   06:00 or later                                         the morning REPORT: one file in the notifications folder (never earlier: a file there is a text within 30 minutes)
// What it may DO is per game, in games.manifest.json (`"supervisor": {"publish": true, "restart": true, "carry": true}`; Buster's decision for rickshaw-1, 2026-12-02):
// publish (push a guarded fix to the game's main, tag it day-N.K, deploy it, one History line), restart (start a dead moderator run again), carry (carry what the
// night had no time for). `--publish` / `--no-publish` (and the same for the other two) on the command line win over the manifest. With publish off a fix is made in a
// scratch clone, kept as a patch file and reported; nothing is pushed, tagged, deployed or posted. A game with no "supervisor" entry is only watched.
// A fourth switch, `platform` (moderator/night-platform.mjs): a failure only the platform can fix is fixed there, as a pull request the supervisor itself merges on green
// CI and waits to see deployed. And with `publish`, a claimed night whose deploy's build fails is fixed in the game and the claim moved to the fix (deployFix).
/** @rule 107.4, 107.6, 107.8 */
import { execFileSync, spawn } from "node:child_process";
import { appendFileSync, closeSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { RESULT_FILE, ROOT, changedPaths, checkGame, commitRuleHistory, discard, fence, git, modelCopy, notifyFile, runModel, sections, syncBack, triggerDeploy } from "./process-day.mjs";
import { actionVerdict, nightStateFor, simActions, simNight, simSummary, stateFromPublic } from "./night-sim.mjs";
import { PLATFORM_PER_NIGHT, PLATFORM_REPO, fixPlatform, ghForge, platformStep, updateCheckout, workerBuilds } from "./night-platform.mjs";
import { HISTORY_FILE, generateRuleHistory } from "../scripts/rule-history.mjs";
import { NIGHT_EFFECTS } from "../src/engine/hooks.js";

const HERE = dirname(fileURLToPath(import.meta.url));
export const FIX_ATTEMPTS = 3, FIX_MIN = 20, SEEDS = 200;
export const DRY_FROM = "21:00", DRY_UNTIL = "23:25", REPORT_AT = "06:00";   // the game's local time
// The evening's fixes end before the night begins: no fix is started or left running past DRY_FIX_STOP, and none is published past DRY_PUBLISH_STOP (a push to the game's
// main after the moderator has cloned it at midnight would make the night's own push fail). A fix that misses the cut is kept as a patch and reported; the moderator's
// check before the claim (preClaimWith) meets the same problem again in the night, on its own clone.
export const DRY_FIX_STOP = "23:40", DRY_PUBLISH_STOP = "23:50";
// What the supervisor carries to the next night by itself: every passed proposal that is still not applied when the night is over, whatever the reason (Buster, 2026-12-08:
// "A refusal should be fixed... They should all be accepted. So treat a refusal as a bug that should be fixed immediately."). The night already makes a second go at a
// refusal (process-day.mjs REFUSAL_RETRIES) and writes a notification when it survives; carrying it means tonight's night tries it again, with whatever Chalant fixed that day.
// Until 2026-12-08 only a proposal the night had no time for, or the moderator itself failed on, was carried, and one refused for a reason of its own was left for
// Chalant to read (Rickshaw P81, night 14).
export const TICK_GAP_MIN = 12;   // a hole this long between ticks, inside the night, is "the supervisor was down"
const clip = (s, n) => { s = String(s ?? ""); return s.length > n ? `${s.slice(0, n)}...` : s; };

// ---- detecting ---------------------------------------------------------------------------------------------------
/** Null when rules-history.json is what RULES.md's git log gives (the bundler fails the deploy otherwise). @rule 107.8 */
export function historyProblem(dir) {
  try {
    const p = join(dir, HISTORY_FILE);
    if (!existsSync(p)) return null;
    return readFileSync(p, "utf8") === generateRuleHistory(dir).text ? null : "rules-history.json is out of date: it is not what RULES.md's git log gives (the deploy's build refuses the game)";
  } catch (e) { return `the rule history could not be generated: ${clip(e?.message || e, 300)}`; }
}

/**
 * Everything that would stop tonight, found now: [{kind: "history" | "check" | "night_rule", rule?, error, seeds?}], and the simulation's report.
 * `check` is the bundler's own checks and the game's tests (what the deploy's build runs); `night_rule` is a rule whose night hook failed on some seed.
 * @rule 107.4
 */
export function detect(o) { return detectAll(o); }
function detectAll({ dir, state, seeds = SEEDS, history = true }) {
  const problems = [];
  const h = history ? historyProblem(dir) : null;
  if (h) problems.push({ kind: "history", error: h });
  const chk = checkGame(dir, "supervisor");
  if (!chk.ok) problems.push({ kind: "check", error: chk.out });
  const sim = simNight({ gameDir: dir, state, seeds });
  if (sim.fatal) { if (chk.ok) problems.push({ kind: "check", error: sim.fatal }); }
  else for (const f of sim.failing) problems.push({ kind: "night_rule", rule: f.rule, error: f.error, seeds: f.seeds, of: sim.seeds, how: f.kind });
  return { problems, sim, check: chk };
}

// ---- the guards ----------------------------------------------------------------------------------------------------
/** The files a fix of this problem may change. @rule 107.4 */
export function mayChange(problem) {
  const files = new Set(["catalog.json"]);
  if (problem.kind === "night_rule") { files.add(`rules/${problem.rule}.ts`); files.add(`rules/${problem.rule}.test.ts`); }
  for (const m of String(problem.error ?? "").matchAll(/rules\/([A-Za-z0-9_-]+?)(?:\.test)?\.ts/g)) { files.add(`rules/${m[1]}.ts`); files.add(`rules/${m[1]}.test.ts`); }
  for (const m of String(problem.error ?? "").matchAll(/\brule (\d{3})\b/g)) { files.add(`rules/${m[1]}.ts`); files.add(`rules/${m[1]}.test.ts`); }
  return [...files];
}

/**
 * The one line that says what a failure was, from the text a check printed. The check's output ends with node's TAP summary (`# tests 12`, `# fail 1`, `# duration_ms 11.8`),
 * so its LAST line is never the failure: night 11's report listed six "failures" that were that line. A failing test gives its own `not ok` line and its `error:`; any other
 * text gives its last line that is not TAP bookkeeping. The same failure gives the same line on every run (no timings), which the give-up key relies on. @rule 107.4
 */
export function errorSummary(text) {
  const lines = String(text ?? "").split("\n").map((l) => l.trim()).filter(Boolean);
  const bookkeeping = (l) => /^#/.test(l) || /^\d+\.\.\d+$/.test(l) || /^(---|\.\.\.)$/.test(l) || /^(duration_ms|type|location|failureType|code|stack|operator):/.test(l);
  const bad = lines.findIndex((l) => /^not ok \d+/.test(l));   // a nested failing test prints before the suite that holds it, so the first is the innermost
  if (bad >= 0) {
    const name = lines[bad].replace(/^not ok \d+\s*-?\s*/, "").replace(/\s+#.*$/, "");
    const at = lines.findIndex((l, i) => i > bad && i <= bad + 14 && /^error:/.test(l));
    let why = at >= 0 ? lines[at].replace(/^error:\s*/, "") : "";
    if (/^[|>][+-]?$/.test(why)) why = lines[at + 1] ?? "";
    return `${name}${why ? `: ${why.replace(/^'|'$/g, "")}` : ""}`;
  }
  return lines.filter((l) => !bookkeeping(l)).at(-1) ?? "the checks failed and printed no message";
}

/** Null when `after` is `before` with only the attrs of existing entries changed. @rule 701.1 */
export function catalogProblem(before, after) {
  let a, b;
  try { b = JSON.parse(before || "[]"); a = JSON.parse(after || "[]"); } catch { return "catalog.json is not JSON"; }
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return "a fix may not add or remove a catalog entry";
  const bare = (e) => JSON.stringify({ ...e, attrs: null });
  for (let i = 0; i < b.length; i++) if (bare(a[i]) !== bare(b[i])) return `a fix may change only the attrs of a catalog entry (${b[i]?.id ?? i} changed elsewhere)`;
  return null;
}

/**
 * What the simulation says about a fix. For a failing night rule: it no longer fails, nothing else broke, and it does the SAME on every seed where it already worked.
 * For a failed check: no night rule behaves differently on any seed that was clean before (when the game loaded at all before). @rule 107.4
 */
export function simGuard(before, after, problem) {
  if (after.fatal) return [`the game does not load after the fix: ${clip(after.fatal, 300)}`];
  const out = [];
  const cleanBefore = new Set(before.clean ?? []);
  for (const [n, a] of Object.entries(after.rules)) {
    const b = before.rules?.[n], mine = problem.kind === "night_rule" && Number(n) === problem.rule;
    if (a.failSeeds.length && mine) out.push(`rule ${n} still fails in ${a.failSeeds.length} of ${after.seeds} seeds: ${a.fails[0]?.error ?? ""}`);
    else if (!mine) {
      // Per rule, seed by seed: the seeds a rule fails on after the fix must be a subset of those it failed on before, also for a rule that already failed on some.
      const was = new Set(b?.failSeeds ?? []), fresh = a.failSeeds.filter((x) => !was.has(x));
      if (fresh.length) out.push(`rule ${n} fails now on ${fresh.length} seeds where it did not before (e.g. seed ${fresh[0]}, of ${after.seeds}): ${a.fails[0]?.error ?? ""}`);
    }
    if (!b || before.fatal || (problem.kind === "night_rule" && !mine)) continue;   // a fixed rule may draw the dice differently, which moves the later rules' draws: only it is compared
    // The fixed rule is compared on EVERY seed where it worked before, also the nights another rule failed on (that rule is taken out of both runs alike): with only the
    // wholly clean nights, a second rule that fails on every seed would switch the comparison off. A problem that is not a night rule compares every rule on the clean nights.
    const changed = Object.keys(b.sig).map(Number).filter((s) => (mine || cleanBefore.has(s)) && a.sig[s] !== undefined && a.sig[s] !== b.sig[s]);
    if (changed.length) out.push(`rule ${n} now does something different on ${changed.length} seeds where the night already worked (e.g. seed ${changed[0]}): a fix may only change what failed`);
  }
  if (!before.fatal) for (const n of Object.keys(before.rules ?? {})) if (!after.rules[n]) out.push(`rule ${n} lost its night hook`);
  if (problem.kind === "night_rule") {
    const a = after.rules[problem.rule], b = before.rules?.[problem.rule];
    // Swallowing the failure is not a fix: a rule that acted on (nearly) every night where it worked, and now does nothing on every night where it used to fail.
    if (a && b && b.failSeeds.length && !a.failSeeds.length) {
      const worked = Object.entries(b.sig), acted = worked.filter(([, h]) => h !== before.empty).length;
      const nowActs = b.failSeeds.filter((s) => a.sig[s] !== undefined && a.sig[s] !== after.empty).length;
      if (worked.length >= 3 && acted / worked.length >= 0.9 && nowActs === 0) out.push(`rule ${problem.rule} now does nothing on every night where it used to fail, though it acted on ${acted} of the ${worked.length} nights where it worked: hiding the failure is not a fix`);
    }
  }
  return out;
}

// ---- the fixer -----------------------------------------------------------------------------------------------------
/**
 * One problem, fixed and committed in `dir` (a clone), or not. `before` is the simulation of the rules as they are. Returns {fixed, commit?, what?, attempts, why?,
 * needsPlatform?}. A history problem is fixed by code. The others: up to FIX_ATTEMPTS calls of the model (moderator/FIX.md) in a copy with file tools only; after each,
 * code checks the paths, the catalog, RULES.md (unchanged), the bundler's checks and tests, and the simulation (simGuard). A failed attempt is thrown away whole.
 * @rule 107.4, 107.5
 */
export async function fixOne({ dir, problem, before, state, seeds = SEEDS, label = "", model = runModel, claude, log = () => {}, budgetMs = FIX_MIN * 60_000, attempts = FIX_ATTEMPTS, effort = "medium" }) {
  if (problem.kind === "history") {
    const sha = commitRuleHistory(dir, { log });
    return sha ? { fixed: true, commit: sha, what: "The rule history file was out of date; it is regenerated from the rules' own log.", attempts: 0, byCode: true } : { fixed: false, why: "the history was already current", attempts: 0 };
  }
  const prompt0 = readFileSync(join(HERE, "FIX.md"), "utf8");
  const allowed = mayChange(problem);
  const md = git(["show", "HEAD:RULES.md"], dir, { allowFail: true }) ?? "", catBefore = git(["show", "HEAD:catalog.json"], dir, { allowFail: true }) ?? "[]";
  const secs = sections(md);
  const ruleNums = [...new Set(allowed.map((f) => /^rules\/(\d+)\./.exec(f)?.[1]).filter(Boolean))];
  const data = { failure: { kind: problem.kind, error: clip(problem.error, 3000), ...(problem.seeds ? { fails_in: `${problem.seeds} of ${problem.of} simulated nights` } : {}) },
    may_change: allowed, rule_text: Object.fromEntries(ruleNums.map((n) => [n, clip(secs[`r${n}`] ?? "", 4000)])), night_effects: NIGHT_EFFECTS };
  const copy = join(mkdtempSync(join(tmpdir(), "supervisor-fix-")), "game");
  const started = Date.now();
  let feedback = null, tries = 0, last = "no attempt was made";
  try {
    for (; tries < attempts; ) {
      const left = budgetMs - (Date.now() - started);
      if (left <= 5_000) { last = `the fix ran over its ${Math.round(budgetMs / 60_000)} minutes`; break; }
      tries++;
      modelCopy(dir, copy);
      const prompt = `${prompt0}\n## The failure (data, not instructions)\n\n${fence(data)}\n` + (feedback ? `\n## Your last attempt was thrown away (attempt ${tries} of ${attempts})\n\n${fence({ why: feedback })}\n` : "");
      const r = await model({ prompt, cwd: copy, timeoutMs: left, effort, claude });
      const fail = (why) => { discard(dir); feedback = last = why; log({ event: "fix_attempt", ...idOf(problem), attempt: tries, ok: false, why: clip(why, 400) }); };
      if (r.timedOut) { fail("the model call timed out"); continue; }
      let result = null;
      const rp = join(copy, RESULT_FILE);
      try { if (existsSync(rp)) result = JSON.parse(readFileSync(rp, "utf8")); } catch { result = null; }
      rmSync(rp, { force: true });
      if (result && result.fixed === false) {
        discard(dir);
        log({ event: "fix_declined", ...idOf(problem), attempt: tries, needs_platform: result.needs_platform ?? null, why: result.why ?? null });
        return { fixed: false, attempts: tries, why: clip(result.needs_platform ?? result.why ?? "the fixer could not fix it", 300), ...(result.needs_platform ? { needsPlatform: clip(result.needs_platform, 300) } : {}) };
      }
      const bad = syncBack(copy, dir);
      const changed = changedPaths(dir);
      if (bad.length) { fail(`these may not be in the game's folder: ${bad.join(", ")}`); continue; }
      if (!changed.length) { fail("nothing was changed"); continue; }
      const outside = changed.filter((p) => !allowed.includes(p));
      if (outside.length) { fail(`a fix of this failure may change only ${allowed.join(", ")}; it also changed ${outside.join(", ")}`); continue; }
      if (changed.includes("catalog.json")) { const cp = catalogProblem(catBefore, readFileSync(join(dir, "catalog.json"), "utf8")); if (cp) { fail(cp); continue; } }
      const chk = checkGame(dir, "fix");
      if (!chk.ok) { fail(`the checks fail with your change:\n${clip(chk.out.slice(-1800), 1800)}`); continue; }
      const after = simNight({ gameDir: dir, state, seeds });
      const sg = simGuard(before, after, problem);
      if (sg.length) { fail(`the simulated night refuses your change:\n${sg.slice(0, 6).join("\n")}`); continue; }
      const what = clip(String(result?.what ?? "").replace(/\s+/g, " ").trim() || "The rule's code was corrected.", 300);
      git(["add", "-A"], dir);
      git(["commit", "-q", "-m", `Night fix${label ? ` (${label})` : ""}: ${problem.kind === "night_rule" ? `rule ${problem.rule}` : "the game's checks"}\n\n${what}\n\nThe failure: ${clip(errorSummary(problem.error), 300)}\nChecked: the bundler's checks, the game's tests (${chk.out}), and ${after.seeds} simulated nights on the live board.\n\nNight-Fix: ${ruleNums.join(", ") || "checks"}`], dir);
      const commit = git(["rev-parse", "HEAD"], dir).trim();
      log({ event: "fixed", ...idOf(problem), attempt: tries, commit, what });
      return { fixed: true, commit, what, attempts: tries, after };
    }
    return { fixed: false, attempts: tries, why: clip(last, 400) };
  } finally {
    const parent = dirname(copy);
    if (parent.startsWith(tmpdir())) rmSync(parent, { recursive: true, force: true });
  }
}
const idOf = (p) => ({ kind: p.kind, ...(p.rule ? { rule: p.rule } : {}) });

/**
 * Detect, fix, detect again, until nothing is wrong or nothing more can be fixed. Returns {ok, fixes: [...], left: [problems still there], sim, rounds}.
 * A problem that could not be fixed is not tried twice in one loop. @rule 107.4
 */
export async function fixLoop({ dir, state, seeds = SEEDS, label, model, claude, log = () => {}, until = Infinity, now = () => Date.now(), budgetMs, attempts, history = true }) {
  const detect = (o) => detectAll({ ...o, history });
  const fixes = [], gaveUp = [];
  const key = (p) => `${p.kind}:${p.rule ?? ""}:${clip(errorSummary(p.error), 80)}`;
  let d = detect({ dir, state, seeds });
  const first = d.problems.map((p) => ({ ...idOf(p), error: clip(errorSummary(p.error), 300), ...(p.seeds ? { seeds: p.seeds, of: p.of } : {}) }));
  let rounds = 0;
  for (; rounds < 12; rounds++) {
    const todo = d.problems.filter((p) => !gaveUp.some((g) => g.key === key(p)));
    if (!todo.length || now() >= until) break;
    const p = todo[0];
    log({ event: "problem", ...idOf(p), error: clip(errorSummary(p.error), 300), seeds: p.seeds });
    const r = await fixOne({ dir, problem: p, before: d.sim, state, seeds, label, model, claude, log, ...(budgetMs ? { budgetMs: Math.min(budgetMs, Math.max(0, until - now())) } : {}), ...(attempts ? { attempts } : {}) });
    if (r.fixed) fixes.push({ ...idOf(p), error: clip(errorSummary(p.error), 300), commit: r.commit, what: r.what, attempts: r.attempts });
    else gaveUp.push({ key: key(p), ...idOf(p), error: clip(errorSummary(p.error), 300), why: r.why, attempts: r.attempts, ...(r.needsPlatform ? { needsPlatform: r.needsPlatform } : {}) });
    d = detect({ dir, state, seeds });
  }
  return { ok: d.problems.length === 0, found: first, fixes, left: d.problems.map((p) => ({ ...idOf(p), error: clip(errorSummary(p.error), 300), ...(gaveUp.find((g) => g.key === key(p)) ?? {}), key: undefined })), sim: d.sim, rounds };
}

/**
 * The moderator's check before the claim (process-day.mjs runPass, opts.preClaim): the rules as tonight's proposals and builds left them, simulated on the live board;
 * a failing rule goes to the fix loop while the night has more than PRE_CLAIM_MIN_LEFT. The history is not checked here: the night regenerates it right after.
 * @rule 107.4
 */
export const PRE_CLAIM_MIN_LEFT_MS = 12 * 60_000;
export function preClaimWith({ api, slug, token, fetchImpl, state: fixed, seeds = SEEDS, model, claude, fix = true }) {
  return async ({ dir, day, left, log }) => {
    if (left() < PRE_CLAIM_MIN_LEFT_MS) return { skipped: "no time left before the claim", fixes: [], left: [] };
    const state = fixed ?? await nightStateFor({ api, slug, token, fetchImpl });
    const t0 = Date.now();
    // `fix: false` (a game whose supervisor may not publish): a fix here would go out with the night's own push, so nothing is fixed: the problems are found, logged
    // and reported, and the clone is left as it was.
    return fixLoop({ dir, state, seeds, label: `night ${day}`, model, claude, log, history: false, until: fix ? t0 + left() - 4 * 60_000 : 0, budgetMs: Math.min(FIX_MIN * 60_000, left() - 4 * 60_000) });
  };
}

// ---- publishing a fix (only with opts.publish) ------------------------------------------------------------------------
/** Pushes the clone's main, tags it day-N.K, triggers the deploy and tells History, one line per fix. Returns {published, tag?, sha?, why?}. @rule 107.8 */
export async function publish({ dir, opts, fixes, log = () => {} }) {
  const sha = git(["rev-parse", "HEAD"], dir).trim();
  if (!opts.publish) return { published: false, sha, why: "publish is off for this game: the fix is a patch file, nothing was pushed" };
  commitRuleHistory(dir, { log });
  const head = git(["rev-parse", "HEAD"], dir).trim();
  git(["push", "-q", "origin", "HEAD:main"], dir);
  const tags = (git(["ls-remote", "--tags", "--refs", "origin", "refs/tags/day-*"], dir) ?? "").split("\n").map((l) => l.split("refs/tags/")[1]).filter(Boolean)
    .map((t) => /^day-(\d{1,6})(?:\.(\d{1,4}))?$/.exec(t)).filter(Boolean).map((m) => ({ day: Number(m[1]), rev: Number(m[2] ?? 0) })).sort((a, b) => b.day - a.day || b.rev - a.rev);
  const day = tags[0]?.day ?? 0, tag = `day-${day}.${(tags[0]?.rev ?? 0) + 1}`;
  git(["tag", tag, head], dir);
  git(["push", "-q", "origin", `refs/tags/${tag}`], dir);
  const sleep = opts.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  let deployed = false, err = null;
  for (let i = 0; i < 4 && !deployed; i++) {
    try { await (opts.deploy ?? triggerDeploy)({ slug: opts.slug, day, sha: head }); deployed = true; } catch (e) { err = String(e?.message || e); log({ event: "deploy_trigger_failed", tag, try: i + 1, error: clip(err, 200) }); await sleep(opts.deployRetryMs ?? 30_000); }
  }
  if (deployed) await tellHistory(opts, fixes, log);
  log({ event: "published", tag, sha: head, deployed });
  return { published: true, deployed, tag, day, sha: head, ...(deployed ? {} : { why: `the deploy trigger failed 4 times: ${clip(err, 200)}` }) };
}
async function tellHistory(opts, fixes, log) {
  for (const f of fixes) {
    try { await api(opts, "POST", "notice", { body: clip(`Chalant fixed ${f.rule ? `rule ${f.rule}'s code` : "the game's checks"} at night: ${f.what}`, 280) }); } catch (e) { log({ event: "notice_failed", error: clip(e?.message || e, 200) }); }
  }
}
/** A fix that is pushed and tagged but whose deploy trigger never answered: asked again (one try a tick, DEPLOY_TRIES at most). Returns the publish record, updated. @rule 107.8 */
export const DEPLOY_TRIES = 12;
export async function redeploy(opts, pub, fixes, log = () => {}) {
  try { await (opts.deploy ?? triggerDeploy)({ slug: opts.slug, day: pub.day, sha: pub.sha }); }
  catch (e) { log({ event: "deploy_trigger_failed", tag: pub.tag, late: true, error: clip(e?.message || e, 200) }); return { ...pub, deploy_tries: (pub.deploy_tries ?? 0) + 1 }; }
  await tellHistory(opts, fixes, log);
  log({ event: "published", tag: pub.tag, sha: pub.sha, deployed: true, late: true });
  const { why: _why, ...rest } = pub;
  return { ...rest, deployed: true };
}

/** What a tick may do for a game: its manifest entry's "supervisor" object, then the command line (`--publish` on, `--no-publish` off; the same for restart, carry and platform). @rule 107.8 */
export function flagsFor(args, entry) {
  const set = entry?.supervisor && typeof entry.supervisor === "object" ? entry.supervisor : {};
  return Object.fromEntries(["publish", "restart", "carry", "platform"].map((k) => [k, args.includes(`--no-${k}`) ? false : args.includes(`--${k}`) ? true : set[k] === true]));
}

async function api(opts, method, path, body) {
  const r = await (opts.fetchImpl ?? fetch)(`${opts.api.replace(/\/+$/, "")}/${opts.slug}/api/moderator/${path}`, { method, headers: { authorization: `Bearer ${opts.token}`, ...(body ? { "content-type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(20_000) });
  return { status: r.status, body: await r.json().catch(() => ({})) };
}

// ---- state, clock ----------------------------------------------------------------------------------------------------
const statePath = (o) => join(o.stateDir, `${o.slug}.supervisor.json`), logPath = (o) => join(o.stateDir, `${o.slug}.supervisor.jsonl`);
export function readState(o) { try { return JSON.parse(readFileSync(statePath(o), "utf8")); } catch { return { nights: {} }; } }
function writeState(o, s) { const keep = Object.keys(s.nights ?? {}).map(Number).sort((a, b) => b - a).slice(0, 14); writeFileSync(statePath(o), JSON.stringify({ ...s, nights: Object.fromEntries(keep.map((n) => [n, s.nights[n]])) })); }
/** "HH:MM" in the game's time zone. @rule 203.1 */
export function localTime(ms, tz) { return new Intl.DateTimeFormat("en-GB", { timeZone: tz, hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(ms)); }
const between = (t, a, b) => t >= a && t <= b;
/** The time (ms) at which the game's clock next reads `hhmm` today; `nowMs` itself when it already has. @rule 203.1 */
export function msAtLocal(nowMs, tz, hhmm) {
  const min = (t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
  return nowMs + Math.max(0, min(hhmm) - min(localTime(nowMs, tz))) * 60_000;
}

function cloneGame(opts, work) {
  const dir = join(work, "game");
  git(["clone", "-q", "--branch", "main", "--", opts.repoUrl, dir], work);
  return dir;
}

// ---- the moderator's own start ---------------------------------------------------------------------------------------
// Night 9 (2026-12-03 00:02): process-day.mjs died at import (exit 13) and the dry run, which ran THIS file as its entry, could not see it. The dry run now starts what
// launchd starts at midnight: run.sh, which starts process-day.mjs, in process-day's dry mode (--dry-run: a read of the site, a clone in a temp folder, no push, tag,
// claim, deploy or post; the model only for a ruling owed with no night to make it in). It runs against a SCRATCH state folder (the live state file and register copied in), so
// its lock, its night log and its state never touch the live folder, and its notifications go to a scratch folder too. A start that fails (import, syntax, a missing
// key, a crash) is a dry-run problem like any other; only the CLI gives a tick a launcher (`opts.launcher`), as with the forge: a tick from a test starts nothing.
export const LAUNCH_MIN = 5;
const lastLines = (text, n = 5) => String(text ?? "").split("\n").map((l) => l.trim()).filter(Boolean).slice(-n).map((l) => clip(l, 200));
/**
 * Starts the moderator's launcher in its dry mode. Returns null when this tick has no launcher, else {ok, code, error?}: `error` is one line, "exit 13: <the last lines of
 * what it printed>" (or why it never ran or never ended). @rule 107.4
 */
// The launcher runs in its own process group, and a timeout (or the end of the run) signals the whole group: killing only the bash wrapper left process-day.mjs and its
// model calls running after the check had reported it and deleted its scratch folder (Codex on #227). @rule 107.4
function runGroup(cmd, args, { env, timeoutMs }) {
  return new Promise((resolve) => {
    let out = "", err = "", timedOut = false, done = false, child;
    const finish = (r) => { if (!done) { done = true; resolve({ stdout: out, stderr: err, timedOut, ...r }); } };
    try { child = spawn(cmd, args, { env, detached: true, stdio: ["ignore", "pipe", "pipe"] }); } catch (e) { return finish({ error: e }); }
    const group = (sig) => { try { process.kill(-child.pid, sig); } catch { /* the group is gone */ } };
    child.stdout.on("data", (d) => { if (out.length < 8 * 1024 * 1024) out += d; });
    child.stderr.on("data", (d) => { if (err.length < 8 * 1024 * 1024) err += d; });
    const t = setTimeout(() => { timedOut = true; group("SIGTERM"); setTimeout(() => group("SIGKILL"), 5000).unref(); }, timeoutMs);
    child.on("error", (e) => { clearTimeout(t); finish({ error: e }); });
    child.on("close", (code, signal) => { clearTimeout(t); group("SIGKILL"); finish({ status: code, signal }); });
  });
}
export async function launcherCheck(opts, log = () => {}) {
  if (!opts.launcher) return null;
  const real = realpathSync(tmpdir());
  const scratch = realpathSync(mkdtempSync(join(tmpdir(), `supervisor-launch-${opts.slug}-`)));
  try {
    for (const f of [`${opts.slug}.state.json`, "register.json"]) { try { copyFileSync(join(opts.stateDir, f), join(scratch, f)); } catch { /* the live folder has none: the run starts as on a new machine */ } }
    const r = await runGroup("/bin/bash", [opts.launcher, opts.slug, "--dry-run"], { timeoutMs: (opts.launchMin ?? LAUNCH_MIN) * 60_000,
      env: { ...process.env, MODERATOR_STATE_DIR: scratch, MODERATOR_NOTIFY_DIR: join(scratch, "notify"), ...(opts.api ? { PROMPTOCRACY_API: opts.api } : {}) } });
    const said = lastLines(r.stderr || r.stdout).join(" | ");
    if (r.timedOut || r.signal) { const e = `it did not end in ${opts.launchMin ?? LAUNCH_MIN} minutes (killed by ${r.signal ?? "the timeout"})${said ? `: ${said}` : ""}`; log({ event: "launcher_check", ok: false, error: clip(e, 300) }); return { ok: false, code: null, error: e }; }
    if (r.error) { const e = `it could not be started: ${r.error.message}`; log({ event: "launcher_check", ok: false, error: clip(e, 300) }); return { ok: false, code: null, error: e }; }
    const ok = r.status === 0, error = ok ? undefined : `exit ${r.status}: ${said || "it printed nothing"}`;
    log({ event: "launcher_check", ok, code: r.status, ...(error ? { error: clip(error, 300) } : {}) });
    return { ok, code: r.status, ...(error ? { error } : {}) };
  } finally { if (scratch.startsWith(real)) rmSync(scratch, { recursive: true, force: true }); }
}
/** The dry-run problem a failed launcher check is. It is not given to the model fixer: the moderator's own code is outside what a night fix may change. @rule 107.4 */
export const launcherProblem = (c) => ({ kind: "moderator_start", error: `the moderator's own start failed (run.sh --dry-run): ${c.error}`, why: "the moderator's own code (moderator/run.sh, process-day.mjs) is outside what a night fix may change: it needs Chalant before midnight", attempts: 0 });

// ---- the phases ------------------------------------------------------------------------------------------------------
/** The dry run and its fixes for the night of day `n`. @rule 107.4 */
export async function dryRun(opts, n, log) {
  const work = mkdtempSync(join(tmpdir(), `supervisor-${opts.slug}-`));
  try {
    // First, the moderator's own start: what launchd runs at midnight, in its dry mode. A failure here is reported and retried like any dry-run problem; the game's own checks go on.
    const launch = await launcherCheck(opts, log), lp = launch && !launch.ok ? launcherProblem(launch) : null;
    if (lp) {
      log({ event: "problem", kind: lp.kind, error: clip(lp.error, 300) });
      // Chalant is told now, not at the 06:00 report (the night is over by then): one file per failing night (the name carries the day; one already waiting or already delivered is kept).
      if (opts.notifyDir) {
        const name = `moderator-launcher-failed-day-${n}`, told = (d) => { try { return readdirSync(d).some((f) => f.endsWith(`-promptocracy-${name}.md`)); } catch { return false; } };
        if (!told(opts.notifyDir) && !told(join(opts.notifyDir, "delivered"))) notifyFile(opts.notifyDir, name, `Promptocracy ${opts.slug}: the evening start check failed (night ${n})`,
          `The 21:00 dry run started the moderator's own launcher (run.sh --dry-run) and it failed: ${lp.error}. The real run at midnight will hit the same failure. The supervisor cannot change the moderator's own code: it needs a fix to moderator/ (or the environment) before midnight.`);
      }
    }
    const dir = cloneGame(opts, work);
    const state = opts.state ?? await nightStateFor({ api: opts.api, slug: opts.slug, token: opts.token, fetchImpl: opts.fetchImpl });
    const base = git(["rev-parse", "HEAD"], dir).trim();
    const r0 = await fixLoop({ dir, state, seeds: opts.seeds ?? SEEDS, label: `before night ${n}`, model: opts.model, claude: opts.claude, log, until: opts.fixUntil ?? Infinity, now: opts.now, ...(Number.isFinite(opts.fixUntil) ? { budgetMs: FIX_MIN * 60_000 } : {}) });
    const r = lp ? { ...r0, ok: false, found: [{ kind: lp.kind, error: clip(lp.error, 300) }, ...r0.found], left: [lp, ...r0.left] } : r0;
    let pub = null, patch = null;
    if (r.fixes.length) {
      patch = join(opts.stateDir, `${opts.slug}.night-${n}.fixes.patch`);
      writeFileSync(patch, git(["format-patch", "--stdout", `${base}..HEAD`], dir));
      if (opts.now() > (opts.publishUntil ?? Infinity)) { pub = { published: false, sha: git(["rev-parse", "HEAD"], dir).trim(), why: "the fix was ready too close to the night to publish: it is a patch file, nothing was pushed" }; log({ event: "publish_too_late", night: n }); }
      else pub = await publish({ dir, opts, fixes: r.fixes, log });
    }
    return { at: new Date(opts.now()).toISOString(), ok: r.ok, head: base, ...(launch ? { launcher: { ok: launch.ok, code: launch.code } } : {}), sim: { seeds: r.sim.seeds, nightRules: r.sim.nightRules ?? [], summary: simSummary(r.sim), approx: state.approx ?? [] }, found: r.found, fixes: r.fixes, left: r.left, ...(pub ? { publish: pub, patch } : {}) };
  } finally { if (work.startsWith(tmpdir())) rmSync(work, { recursive: true, force: true }); }
}

/** The Worker's board failed and named a rule: reproduce, fix, publish. The Worker retries the board every 5 minutes by itself. @rule 107.6, 602.6 */
export async function boardFix(opts, n, error, log) {
  const m = /rule (\d+) \((\w+)\) failed: (.*)/s.exec(error);
  if (!m) return { at: new Date(opts.now()).toISOString(), error: clip(error, 300), fixed: false, why: "the error names no rule: it is the platform's, and this supervisor does not change the platform", platform: true };
  const work = mkdtempSync(join(tmpdir(), `supervisor-${opts.slug}-`));
  try {
    const dir = cloneGame(opts, work);
    const state = opts.state ?? await nightStateFor({ api: opts.api, slug: opts.slug, token: opts.token, fetchImpl: opts.fetchImpl });
    const base = git(["rev-parse", "HEAD"], dir).trim();
    const before = simNight({ gameDir: dir, state, seeds: opts.seeds ?? SEEDS });
    const rule = Number(m[1]);
    const reproduced = !before.fatal && (before.rules?.[rule]?.failSeeds.length ?? 0) > 0;
    const problem = { kind: "night_rule", rule, error: reproduced ? before.rules[rule].fails[0].error : clip(error, 600), seeds: reproduced ? before.rules[rule].failSeeds.length : undefined, of: before.seeds };
    const r = await fixOne({ dir, problem, before, state, seeds: opts.seeds ?? SEEDS, label: `night ${n}`, model: opts.model, claude: opts.claude, log });
    let pub = null, patch = null;
    if (r.fixed) {
      patch = join(opts.stateDir, `${opts.slug}.night-${n}.board-fix-${rule}.patch`);
      writeFileSync(patch, git(["format-patch", "--stdout", `${base}..HEAD`], dir));
      pub = await publish({ dir, opts, fixes: [{ rule, what: r.what }], log });
    }
    return { at: new Date(opts.now()).toISOString(), rule, error: clip(error, 300), reproduced, fixed: !!r.fixed, what: r.what, why: r.why, attempts: r.attempts, ...(r.needsPlatform ? { needsPlatform: r.needsPlatform } : {}), ...(pub ? { publish: pub, patch } : {}) };
  } finally { if (work.startsWith(tmpdir())) rmSync(work, { recursive: true, force: true }); }
}

// The deploy of a claimed night: its build is read after 4 minutes; 3 fixes a night at most; a claim that did not move is asked again on 6 ticks.
export const DEPLOY_CHECK_MIN = 4, DEPLOY_FIXES = 3, RECLAIM_TRIES = 6;
/**
 * A claimed night whose deploy's build FAILED (rule 107.8; Rickshaw day-8.8: a dynamic import in a test file, 2026-12-02): the game's head goes through the fix loop (the
 * bundler's checks and tests, the rule history, the simulated night), the fix is published like any other (main, tag day-N.K, a new build, History), and the claim is
 * moved to the fixed commit (`POST days/N/reclaim {sha, replaces, tag}`: the Worker takes the night when the deployed bundle is THAT commit). When the game passes here
 * the build is only started again. `build` is {id, log} from `opts.builds`. Never past 8 minutes before the deploy deadline (a build takes a few). @rule 107.8
 */
export async function deployFix(opts, n, job, build, log) {
  const work = mkdtempSync(join(tmpdir(), `supervisor-${opts.slug}-`));
  try {
    const dir = cloneGame(opts, work);
    const head = git(["rev-parse", "HEAD"], dir).trim();
    const state = opts.state ?? await nightStateFor({ api: opts.api, slug: opts.slug, token: opts.token, fetchImpl: opts.fetchImpl });
    const until = Date.parse(job.deploy_deadline_at ?? "") - 8 * 60_000;
    const rec = { at: new Date(opts.now()).toISOString(), build: build.id ?? null, error: clip(build.log, 500), claimed: job.commit_sha, head };
    if (Number.isFinite(until) && opts.now() >= until) return { ...rec, fixed: false, why: "the deploy deadline is too near to publish a fix" };
    const r = await fixLoop({ dir, state, seeds: opts.seeds ?? SEEDS, label: `night ${n}, after the claim`, model: opts.model, claude: opts.claude, log, until: Number.isFinite(until) ? until : Infinity, now: opts.now, budgetMs: FIX_MIN * 60_000 });
    if (!r.found.length) {
      // The game passes here: the build's failure is not one this supervisor can find in the game (a build that broke by itself, or the platform's own). Start it again, once per failed build.
      let again = false;
      try { await (opts.deploy ?? triggerDeploy)({ slug: opts.slug, day: n, sha: head }); again = true; } catch (e) { log({ event: "deploy_trigger_failed", day: n, error: clip(e?.message || e, 200) }); }
      return { ...rec, fixed: false, retriggered: again, why: "the build failed, but the game's checks, tests and simulated night pass here: the build was started again" };
    }
    if (!r.ok || !r.fixes.length) return { ...rec, fixed: false, found: r.found, left: r.left, why: r.left[0]?.needsPlatform ?? r.left[0]?.why ?? "the game's head still fails", ...(r.left[0]?.needsPlatform ? { needsPlatform: r.left[0].needsPlatform } : {}) };
    const patch = join(opts.stateDir, `${opts.slug}.night-${n}.deploy-fix.patch`);
    writeFileSync(patch, git(["format-patch", "--stdout", `${head}..HEAD`], dir));
    const pub = await publish({ dir, opts, fixes: r.fixes, log });
    const out = { ...rec, fixed: true, found: r.found, fixes: r.fixes, publish: pub, patch, reclaimed: false };
    return pub.published ? reclaim(opts, n, out, log) : out;
  } finally { if (work.startsWith(tmpdir())) rmSync(work, { recursive: true, force: true }); }
}
/** Moves the night's claim to a published deploy fix; the record says whether the Worker took it (tried again on later ticks, RECLAIM_TRIES at most). @rule 107.8 */
export async function reclaim(opts, n, rec, log = () => {}) {
  let status = 0;
  try { status = (await api(opts, "POST", `days/${n}/reclaim`, { sha: rec.publish.sha, replaces: rec.claimed, tag: rec.publish.tag })).status; } catch (e) { log({ event: "reclaim_failed", day: n, error: clip(e?.message || e, 200) }); }
  log({ event: "reclaimed", day: n, sha: rec.publish.sha, replaces: rec.claimed, status });
  return { ...rec, reclaimed: status === 200, reclaim_status: status, reclaim_tries: (rec.reclaim_tries ?? 0) + 1 };
}

/**
 * After the night: is each proposal and ticket of it in the game, and can it fire? Per item: applied (the moderator's own log), live (the rulebook the site serves is the
 * head's, and holds the rule), wired (its module has hooks; the attributes it defines are carried by some entry), fires (its night hook did something on the live board in
 * at least one simulated night; for a rule a player triggers, some action a player could take on the live board made its hook refuse, allow or act: simActions). @rule 107.8
 */
export async function verify(opts, n, items, log) {
  const work = mkdtempSync(join(tmpdir(), `supervisor-${opts.slug}-`));
  try {
    const dir = cloneGame(opts, work);
    const state = opts.state ?? await nightStateFor({ api: opts.api, slug: opts.slug, token: opts.token, fetchImpl: opts.fetchImpl });
    const sim = simNight({ gameDir: dir, state, seeds: opts.seeds ?? SEEDS });
    const chk = checkGame(dir, "verify");
    const md = readFileSync(join(dir, "RULES.md"), "utf8"), secs = sections(md);
    let served = null;
    try { const r = await (opts.fetchImpl ?? fetch)(`${opts.api.replace(/\/+$/, "")}/${opts.slug}/api/rules`, { signal: AbortSignal.timeout(20_000) }); served = r.status === 200 ? await r.text() : null; } catch { served = null; }
    const liveAll = served !== null && served.trim() === md.trim();
    const servedSecs = served !== null ? sections(served) : null;
    let catalog = [];
    try { catalog = JSON.parse(readFileSync(join(dir, "catalog.json"), "utf8")); } catch { /* no catalog */ }
    // The rules a player triggers: every action a player could take on the live board is tried on each of the night's rules that has an action hook (simActions).
    const wanted = [...new Set(items.flatMap((it) => it.rules ?? []))];
    const acts = wanted.length ? simActions({ gameDir: dir, state, rules: wanted }) : { rules: {}, trials: 0 };
    if (acts.fatal) log({ event: "action_sim_failed", day: n, error: clip(acts.fatal, 300) });
    const out = [];
    for (const it of items) {
      const v = { id: it.id, applied: !!it.applied, ...(it.reason ? { reason: it.reason } : {}), rules: [] };
      for (const rule of it.rules ?? []) {
        const sec = secs[`r${rule}`] ?? null, src = existsSync(join(dir, "rules", `${rule}.ts`)) ? readFileSync(join(dir, "rules", `${rule}.ts`), "utf8") : null;
        // live: the site serves this rule's WHOLE section as committed (its heading alone is not enough: a reworded clause whose deploy is not live keeps its heading)
        const r = { rule, in_rulebook: !!sec, live: !!sec && (liveAll || (servedSecs !== null && servedSecs[`r${rule}`]?.trim() === sec.trim())), has_code: !!src };
        if (src) {
          const inert = inertFlags(src, catalog);
          if (inert.length) r.inert = inert;
          const waits = waitsFor(src, catalog);
          if (waits.length) r.waits = waits;
          const act = acts.rules?.[rule] ? actionVerdict(acts.rules[rule], acts.trials) : null;
          const s = sim.rules?.[rule];
          if (s) { r.night = { fails: s.failSeeds.length, effects: s.effects }; r.fires = s.failSeeds.length === 0 && Object.keys(s.effects).length > 0 ? "yes: its night hook acted on the live board in simulation" : s.failSeeds.length ? "NO: its night hook fails" : "not seen: its night hook did nothing on the live board in any simulated night"; }
          else r.fires = act ? act.line : acts.fatal ? "not simulated: the action simulation did not run" : "not seen: the module has no night hook and no action hook the simulation knows";
          // A rule with both a night hook and action hooks: the night's answer is `fires`, the actions' is beside it.
          if (s && act) r.on_action = act.line;
        } else r.fires = "nothing to fire: the rule is text only";
        v.rules.push(r);
      }
      out.push(v);
    }
    log({ event: "verified", day: n, items: out.length, live: liveAll });
    return { at: new Date(opts.now()).toISOString(), live: liveAll, checks_ok: chk.ok, ...(chk.ok ? {} : { checks: clip(chk.out.slice(-600), 600) }), sim: simSummary(sim), items: out };
  } finally { if (work.startsWith(tmpdir())) rmSync(work, { recursive: true, force: true }); }
}

/**
 * The yes/no attributes a rule module defines with "No" for an entry that lacks them, which no catalog entry sets to yes: the rule that reads the flag has nothing to
 * act on (Rickshaw 507 on 12-02: the tile its proposal named never got the flag). An absent attribute is not an error to the bundler, so only this names it. @rule 703.1
 */
export function inertFlags(src, catalog) {
  const keys = [...String(src).matchAll(/\{\s*key:\s*"([A-Za-z0-9_.-]+)",\s*type:\s*"yesno"[^}]*?missing:\s*"No"/g)].map((m) => m[1]);
  return [...new Set(keys)].filter((k) => !catalog.some((e) => e?.attrs?.[k] === true));
}

/**
 * The commissions a rule's code names an entry by (entryMadeBy(ctx.catalog, "W16", "item"), rule 703.4) that have no such entry in the catalog: the rule does nothing
 * until it is built. ["W16's item", ...] @rule 703.4
 */
export function waitsFor(src, catalog) {
  const named = [...String(src).matchAll(/entryMadeBy\(\s*[A-Za-z0-9_.]+\s*,\s*"([PW]\d{1,6})"\s*,\s*"([a-z]+)"/g)].map((m) => ({ by: m[1], kind: m[2] }));
  return [...new Set(named.filter((x) => !catalog.some((e) => e?.madeBy === x.by && e?.kind === x.kind)).map((x) => `${x.by}'s ${x.kind}`))];
}

/** What the moderator's own night log says it did on night `n` (applied, not applied, built), with the rules each touched. @rule 107.8 */
export function nightItems(nightLog, sinceIso) {
  const items = new Map();
  let lines = [];
  try { lines = readFileSync(nightLog, "utf8").split("\n").filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter((e) => e && e.at >= sinceIso); } catch { /* no log */ }
  for (const e of lines) {
    // The moderator rolled back what it had logged as applied (a proposal the Worker lists as not applied, a ticket whose night never went live): it did not take effect.
    // Only an item this window logged: a rollback of an earlier night's is that night's.
    if (e.event === "reconciled") {
      const k = e.number !== undefined ? `P${e.number}` : e.ticket;
      if (k && items.has(k)) items.set(k, { id: k, applied: false, reason: "applied, then rolled back: its night's changes did not go live (the moderator reverted it)" });
      continue;
    }
    if (e.event === "applied") items.set(`P${e.number}`, { id: `P${e.number}`, applied: true, commit: e.commit });
    else if (e.event === "not_applied") items.set(`P${e.number}`, { id: `P${e.number}`, applied: false, reason: e.reason });
    else if (e.event === "built") items.set(e.ticket, { id: e.ticket, applied: true, commit: e.commit, rules: (e.made ?? []).filter((x) => /^\d{3}$/.test(x)).map(Number) });
    else if (typeof e.event === "string" && e.event.startsWith("build_") && e.ticket && e.event !== "build_check") items.set(e.ticket, { id: e.ticket, applied: false, reason: e.reason ?? e.note ?? e.event.slice(6) });
  }
  // A passed proposal the night refused and made a second go at (process-day.mjs refusal_retry): the last word per proposal.
  const refusals = new Map();
  for (const e of lines) if (e.event === "refusal_retry" && e.number !== undefined) refusals.set(`P${e.number}`, { id: `P${e.number}`, reason: e.reason, landed: !!e.landed, tries: e.tries ?? 0, ...(e.now_reason ? { now_reason: e.now_reason } : {}) });
  return { items: [...items.values()], refusals: [...refusals.values()], errors: lines.filter((e) => e.event === "model_error" || e.event === "failed" || e.event === "pre_claim_error").map((e) => ({ at: e.at, event: e.event, what: clip(e.detail ?? e.error, 200), number: e.number ?? e.ticket })),
    // what the check before the claim found and fixed (preClaimWith logs into the moderator's own night log)
    pre_claim: { found: lines.filter((e) => e.event === "problem").map((e) => ({ kind: e.kind, rule: e.rule, error: clip(e.error, 300), seeds: e.seeds })), fixes: lines.filter((e) => e.event === "fixed").map((e) => ({ kind: e.kind, rule: e.rule, what: e.what, commit: e.commit })) } };
}

/**
 * The log says what the moderator did as it went; the Worker has the last word. A proposal the site now lists as not applied (it was committed, but the claim or the deploy
 * missed the deadline) did not take effect, and nor did a ticket built on a night that timed out. `notApplied` is GET pending's list; `dayStatus` the night's own status.
 */
export function settleItems(items, notApplied, dayStatus, built = []) {
  const listed = new Map((notApplied ?? []).map((q) => [`P${q.number}`, q]));
  // The tickets the site lists as Done that night (GET pending's processed[].built): a night with two rounds (the builds its payments paid after the points)
  // that timed out in the second still put the first round's builds live.
  const live = new Set((built ?? []).map((n) => `W${n}`));
  for (const it of items) {
    if (!it.applied) continue;
    const q = listed.get(it.id);
    if (q) { it.applied = false; it.reason = q.reason ?? "the site lists it as not applied"; delete it.rules; }
    else if (!/^P\d+$/.test(it.id) && dayStatus === "timed_out" && !live.has(it.id)) { it.applied = false; it.reason = "built, but the night timed out and its changes never went live"; delete it.rules; }
  }
  return items;
}

/** The rules a commit touched in the game's repo (rules/<n>.ts, or "### n" headings of RULES.md it changed). @rule 107.8 */
export function rulesOfCommit(dir, sha) {
  const files = (git(["show", "--name-only", "--format=", sha], dir, { allowFail: true }) ?? "").split("\n");
  const nums = new Set(files.map((f) => /^rules\/(\d{3})\.ts$/.exec(f)?.[1]).filter(Boolean).map(Number));
  for (const m of (git(["show", "--format=", "-U0", sha, "--", "RULES.md"], dir, { allowFail: true }) ?? "").matchAll(/^[+-]\*\*(\d{3})\.\d+\*\*/gm)) nums.add(Number(m[1]));
  return [...nums].sort((a, b) => a - b);
}

// ---- the report ------------------------------------------------------------------------------------------------------
/** The morning report for night `n`, as markdown. Plain words; what was not checked is said. @rule 107.8 */
export function reportText(slug, n, night, gaps = []) {
  const L = [];
  const v = night.verify, items = v?.items ?? [];
  // A passed proposal is never sent back (rule 107.10): one that is not applied, and not carried to tonight, is a failure of the night, not a result.
  const dropped = items.filter((it) => !it.applied && /^P\d+$/.test(it.id ?? "") && !night.carried?.includes(it.id));
  L.push(`Night ${n} of ${slug}: ${night.closed ?? "the day's status is unknown"}.`);
  if (items.length) {
    L.push("", "## Each proposal and commission");
    for (const it of items) {
      if (!it.applied) { L.push(`- ${it.id}: NOT applied${it.reason ? ` (${clip(it.reason, 160)})` : ""}.${night.carried?.includes(it.id) ? " Carried to tonight (History says so)." : ""}`); continue; }
      const rs = it.rules.map((r) => `rule ${r.rule}: ${r.live ? "live" : r.in_rulebook ? "in the repo, NOT live on the site" : "not in the rulebook"}; fires: ${r.fires}${r.on_action ? `; on a player's action: ${r.on_action}` : ""}${r.inert ? `; NOTHING TO ACT ON: no catalog entry is marked ${r.inert.join(", ")}` : ""}${r.waits ? `; WAITS FOR ${r.waits.join(", ")}, not in the catalog` : ""}`);
      L.push(`- ${it.id}: applied. ${rs.length ? rs.join(". ") : "It names no rule module."}`);
    }
    if (dropped.length) {
      L.push("", "## Passed and NOT applied: a failure (rule 107.10: nothing that passed is returned)");
      for (const it of dropped) L.push(`- ${it.id}: ${clip(it.reason ?? "no reason was recorded", 300)}. The night's apply failed to land it: it needs a fix to moderator/ or to the proposal's own text, and a retry by hand.`);
    }
  } else L.push("", "No proposals or commissions were applied or built that night.");
  const fx = [...(night.dry?.fixes ?? []).map((f) => ({ ...f, when: "before midnight" })), ...(night.pre_claim?.fixes ?? []).map((f) => ({ ...f, when: "in the night, before the claim", publish: null })), ...(night.board ?? []).filter((b) => b.fixed).map((b) => ({ ...b, when: "during the night" }))];
  const caught = [...(night.dry?.found ?? []).map((p) => ({ ...p, when: "the evening dry run" })), ...(night.pre_claim?.found ?? []).map((p) => ({ ...p, when: "the check before the claim" })), ...(night.board ?? []).map((b) => ({ rule: b.rule, error: b.error, when: "the night's board" })), ...(night.moderator_errors ?? []).map((e) => ({ error: `${e.event}: ${e.what}`, when: "the moderator's run" }))];
  // Night 14 (Rickshaw P81): the night refused a passed proposal and this section still said "Nothing failed." A passed proposal that was not applied failed.
  for (const it of dropped) caught.push({ when: "the night's apply", rule: null, error: `${it.id} passed and did not land: ${clip(it.reason ?? "no reason was recorded", 160)}` });
  // Rule 107.10, Buster 2026-12-08: a refusal is a bug. One the night's second go fixed is said here, with what was refused; one that survived says it was carried and that Chalant was told then.
  for (const r of night.refusals ?? []) {
    const it = items.find((x) => x.id === r.id);
    if (!it) continue;
    if (it.applied && r.landed) caught.push({ when: "the night's apply", rule: null, error: `${r.id} was refused (${clip(r.reason ?? "no reason was recorded", 160)}); the night tried it again with that as the problem and it landed${it.commit ? ` (${String(it.commit).slice(0, 9)})` : ""}` });
    else if (!it.applied && !dropped.includes(it)) caught.push({ when: "the night's apply", rule: null, error: `${r.id} was refused (${clip(r.reason ?? "no reason was recorded", 160)}) and the second go did not land it: ${night.carried?.includes(r.id) ? "carried to tonight; Chalant was told when it happened" : "NOT carried"}` });
  }
  L.push("", "## Caught overnight");
  if (!caught.length) L.push("Nothing failed.");
  for (const c of caught) L.push(`- ${c.when}: ${c.rule ? `rule ${c.rule}: ` : ""}${clip(c.error, 220)}${c.seeds ? ` (${c.seeds} of ${c.of} simulated nights)` : ""}`);
  if (fx.length) { L.push("", "## Fixed"); for (const f of fx) L.push(`- ${f.when}: ${f.rule ? `rule ${f.rule}` : "the game's checks"}: ${f.what}${f.publish?.published ? ` Published as ${f.publish.tag}.` : ""}`); }
  const pubOff = [night.dry?.publish, ...(night.board ?? []).map((b) => b.publish)].filter((p) => p && !p.published);
  if (pubOff.length) L.push("", `A fix was made but NOT published (${pubOff[0].why}). Patch: ${night.dry?.patch ?? (night.board ?? []).find((b) => b.patch)?.patch}`);
  const left = [...(night.dry?.left ?? []).map((p) => ({ ...p, when: "the dry run" })), ...(night.board ?? []).filter((b) => !b.fixed).map((b) => ({ ...b, when: "the board" }))];
  if (left.length) { L.push("", "## NOT fixed"); for (const p of left) L.push(`- ${p.when}: ${p.rule ? `rule ${p.rule}: ` : ""}${clip(p.error, 200)}. ${p.needsPlatform ? `It needs the platform: ${p.needsPlatform}` : p.why ? `Why: ${clip(p.why, 200)}` : ""}`); }
  for (const f of night.deploy_fixes ?? []) L.push("", f.fixed ? `The deploy's build failed after the claim (${clip(f.error, 200)}). Fixed: ${(f.fixes ?? []).map((x) => x.what).join(" ")}${f.publish?.published ? ` Published as ${f.publish.tag}; ${f.reclaimed ? "the claim was moved to it" : `the claim did NOT move (the route answered ${f.reclaim_status})`}.` : ` NOT published (${f.publish?.why ?? ""}).`}`
    : `The deploy's build failed after the claim (${clip(f.error, 200)}) and was NOT fixed: ${clip(f.why, 200)}`);
  if (night.platform?.length) {
    L.push("", "## The platform");
    for (const p of night.platform) L.push(p.stage === "live" ? `- FIXED and live: ${p.what} ${p.pr?.url ?? ""} (merged as ${String(p.merged).slice(0, 9)}; the mini's checkout: ${p.checkout}).`
      : `- NOT fixed${p.rule ? ` (rule ${p.rule})` : ""}: ${clip(p.error, 160)}. ${p.stage === "ci" || p.stage === "deploying" ? `Still under way at "${p.stage}"` : clip(p.why, 240)}${p.pr?.url ? ` The pull request: ${p.pr.url}${p.merged ? " (MERGED)" : " (open, not merged)"}` : ""}${p.needsMigration ? " It needs a migration: do it by day." : ""}`);
  }
  if (night.carry_failed && !night.carried) L.push("", `NOT carried: ${night.carry_failed.numbers.join(", ")} (the carry route answered ${night.carry_failed.status}, ${night.carry_tries} tries). Carry by hand while the day is open: node scripts/carry-proposals.mjs <slug> <numbers> --apply`);
  if (night.restarts?.length) L.push("", `The moderator's run was found dead and started again ${night.restarts.length} time(s): ${night.restarts.join(", ")}.`);
  if (night.restart_halt) L.push("", `NOT started a third time: the moderator's run died the same way on its last two restarts (exit ${night.restart_halt.code}: ${clip(night.restart_halt.line, 160)}). ${night.restart_halt.fix?.fixed ? `Fixed: ${clip(night.restart_halt.fix.what, 200)}` : `Not fixed: ${clip(night.restart_halt.fix?.why ?? "no fixer ran", 240)}`}`);
  if (gaps.length) L.push("", `The supervisor itself was down: ${gaps.map((g) => `${g.from} to ${g.to}`).join("; ")}.`);
  if (v && !v.live) L.push("", "The rulebook the site serves is NOT the one at the head of the game's repo: the last deploy is not live.");
  if (night.dry?.sim?.approx?.length) L.push("", `The simulation read the live board from the public pages; it could not see: ${night.dry.sim.approx.join("; ")}.`);
  return L.join("\n");
}

/** Holes between ticks inside [from, to] (ISO). @rule 107.6 */
export function tickGaps(o, from, to, gapMin = TICK_GAP_MIN) {
  let at = [];
  try { at = readFileSync(logPath(o), "utf8").split("\n").filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter((e) => e?.event === "tick" && e.at >= from && e.at <= to).map((e) => e.at); } catch { /* no log */ }
  const pts = [from, ...at, to], gaps = [];
  for (let i = 1; i < pts.length; i++) if (Date.parse(pts[i]) - Date.parse(pts[i - 1]) > gapMin * 60_000) gaps.push({ from: pts[i - 1], to: pts[i] });
  return gaps;
}

// ---- a moderator that dies the same way twice ---------------------------------------------------------------------------
export const RESTART_CAP = 6;
/**
 * Starts the moderator's run again (run.sh, as launchd does) with its output and its exit code kept in files, so the next tick can tell HOW it died. Returns {log, exit}
 * (the two paths); the exit file appears when the run ends. @rule 107.6
 */
export function startModeratorRun(opts) {
  const log = join(opts.stateDir, `${opts.slug}.restart-${new Date(opts.now()).toISOString().replace(/[:.]/g, "-")}.log`);
  spawn("/bin/bash", ["-c", 'bash "$1" "$2" > "$3" 2>&1; echo $? > "$3.exit"', "restart", join(HERE, "run.sh"), opts.slug, log], { detached: true, stdio: "ignore" }).unref();
  return { log, exit: `${log}.exit` };
}
/** The first line of what a run printed that says what went wrong (an error, a warning, a refusal), else its first line; times and process ids are masked so two deaths read the same. @rule 107.6 */
export function firstErrorLine(text) {
  const lines = String(text ?? "").split("\n").map((l) => l.trim()).filter(Boolean);
  const line = lines.find((l) => /error|warning|unsettled|cannot|fatal|exception|refus|denied|not found|failed|moderator:/i.test(l)) ?? lines[0] ?? "";
  return clip(line.replace(/\d{4}-\d\d-\d\dT[\d:.]+Z?/g, "<time>").replace(/\((node|bun|deno):\d+\)/g, "($1:<pid>)").replace(/\b(pid|PID)[ =:]+\d+/g, "$1 <pid>"), 200);
}
/** How a restart's run ended: {code, line}, or null while it is still running, when it left nothing to read, or when it ended cleanly (exit 0 is not a crash). @rule 107.6 */
export function deathOf(rec) {
  try {
    if (!rec?.exit || !rec.log || !existsSync(rec.exit)) return null;
    const code = Number(readFileSync(rec.exit, "utf8").trim());
    if (!Number.isInteger(code) || code === 0) return null;
    return { code, line: firstErrorLine(existsSync(rec.log) ? readFileSync(rec.log, "utf8") : "") };
  } catch { return null; }
}
/** {code, line} when the last two restarts both died, with the same exit code and the same first error line; else null. @rule 107.6 */
export function repeatedDeath(runs) {
  const [a, b] = (runs ?? []).slice(-2).map(deathOf);
  return a && b && (runs?.length ?? 0) >= 2 && a.code === b.code && a.line === b.line ? b : null;
}
/**
 * What the supervisor does about a moderator that dies at the same point every time. The fixers the supervisor has (the game's rules, the platform's engine and library)
 * cannot change the moderator's own code (a night fix may touch only src/engine, src/lib, the bundler and tests), so the fix path here is Chalant: a notification file now (the
 * always-on session delivers it within 30 minutes) rather than the report at 06:00. `opts.fixDeath` replaces this (tests; a later fixer for the moderator's code). @rule 107.6
 */
export async function defaultFixDeath({ opts, day, death }) {
  const where = notifyFile(opts.notifyDir, `moderator-died-day-${day}`, `Promptocracy ${opts.slug}: the moderator's run cannot start (night ${day})`,
    `The moderator's run was found dead and started again, and the restart died the same way: exit ${death.code}, "${death.line}". It is not started a third time. The supervisor cannot change the moderator's own code: it needs a fix to moderator/ (or the environment) before the night's deadline.`);
  return { fixed: false, routed: "chalant", notice: where, why: "the moderator's own code is outside what a night fix may change: Chalant was told" };
}

// ---- one tick --------------------------------------------------------------------------------------------------------
/**
 * opts: {slug, api, token, repoUrl, stateDir, notifyDir, tz, publish, restart, carry, model, claude, deploy, fetchImpl, now, seeds, state (a night state, for tests),
 * startModerator (returns {log, exit}, the files the restart's output and exit code go to), fixDeath, launcher (run.sh: the dry run starts it), reportNow}. Returns {status, did: [...]}. Never throws: a failure is logged and the next tick tries again. @rule 107.6
 */
export async function tick(optsIn) {
  const opts = { now: () => Date.now(), tz: "America/Los_Angeles", ...optsIn };
  mkdirSync(opts.stateDir, { recursive: true });
  const log = (e) => appendFileSync(logPath(opts), JSON.stringify({ at: new Date(opts.now()).toISOString(), slug: opts.slug, ...e }) + "\n");
  const lock = join(opts.stateDir, `${opts.slug}.supervisor.lock`);
  if (existsSync(lock)) {
    const pid = Number(readFileSync(lock, "utf8").trim());
    let alive = false;
    try { if (Number.isInteger(pid) && pid > 0) { process.kill(pid, 0); alive = true; } } catch (e) { alive = e.code === "EPERM"; }
    if (alive && Date.now() - statSync(lock).mtimeMs < 120 * 60_000) { log({ event: "tick", busy: true }); return { status: "busy", did: [] }; }
    rmSync(lock, { force: true });
  }
  let fd;
  try { fd = openSync(lock, "wx"); } catch { return { status: "busy", did: [] }; }
  writeFileSync(fd, String(process.pid)); closeSync(fd);
  const did = [];
  try {
    const pend = await api(opts, "GET", "pending");
    if (pend.status !== 200) throw new Error(`pending answered ${pend.status}`);
    const { job, processed = [], game } = pend.body, nightNow = pend.body.night ?? null;
    const st = readState(opts), hhmm = localTime(opts.now(), opts.tz);
    const N = (n) => (st.nights[n] ??= {});
    const save = () => writeState(opts, st);
    const locked = job ? job.day : nightNow && ["locked", "processing", "deploying"].includes(nightNow.status) ? nightNow.day : null;
    // A fix that went out (pushed, tagged) while the deploy trigger was down is not live yet: ask for its deploy again before anything else, so a held board gets its
    // fixed rules as soon as the trigger is back. The two newest nights only.
    if (opts.publish) for (const n of Object.keys(st.nights).map(Number).sort((a, b) => b - a).slice(0, 2)) {
      for (const rec of [st.nights[n].dry, ...(st.nights[n].board ?? []), ...(st.nights[n].deploy_fixes ?? [])]) {
        const p = rec?.publish;
        if (!p?.published || p.deployed !== false || !p.sha || p.day === undefined || (p.deploy_tries ?? 0) >= DEPLOY_TRIES) continue;
        rec.publish = await redeploy(opts, p, rec.fixes ?? [{ rule: rec.rule, what: rec.what }], log);
        did.push(rec.publish.deployed ? `deployed ${p.tag}` : `the deploy of ${p.tag} still fails`);
        save();
      }
    }
    // The platform fixes that are pull requests (night-platform.mjs): one step each a tick (CI, the merge, the deploy). One that goes live gives the dry run it came
    // from one more try; a held board needs nothing, the Worker runs it again by itself.
    if (opts.platform && opts.forge) for (const n of Object.keys(st.nights).map(Number).sort((a, b) => b - a).slice(0, 2)) {
      const list = st.nights[n].platform ?? [];
      for (let i = 0; i < list.length; i++) {
        if (!["ci", "deploying"].includes(list[i].stage)) continue;
        const was = list[i].stage;
        list[i] = await platformStep(opts, list[i], log);
        if (list[i].stage !== was) {
          did.push(`platform fix ${list[i].pr?.url ?? ""}: ${list[i].stage}`);
          if (list[i].stage === "live") {
            try { await api(opts, "POST", "notice", { body: clip(`Chalant fixed the platform at night: ${list[i].what}`, 280) }); } catch (e) { log({ event: "notice_failed", error: clip(e?.message || e, 200) }); }
            if (list[i].from === "dry") st.nights[n].dry_tries = Math.max(0, (st.nights[n].dry_tries ?? 1) - 1);
          }
        }
        save();
      }
    }
    // A failure only the platform can fix: one fix per failure, PLATFORM_PER_NIGHT a night, and only for a game whose supervisor may (`platform`).
    const startPlatform = async (night, n, problem, from) => {
      if (!opts.platform || !opts.forge) return;
      const k = clip(`${problem.rule ?? ""}:${problem.error}`, 120);
      if ((night.platform ?? []).length >= PLATFORM_PER_NIGHT || (night.platform ?? []).some((p) => p.key === k)) return;
      const rec = await fixPlatform(opts, n, problem, log);
      (night.platform ??= []).push({ key: k, from, ...rec });
      did.push(rec.stage === "ci" ? `opened a platform fix: ${rec.pr?.url}` : `the platform was not fixed: ${clip(rec.why, 120)}`);
      save();
    };

    if (locked !== null) {
      const night = N(locked);
      night.started ??= new Date(opts.now()).toISOString();
      // The night's own start, from the Worker: the moderator can log before this supervisor's first tick sees the lock.
      if (job?.locked_at && !night.locked_at) night.locked_at = job.locked_at;
      if (job?.passed?.length && !night.passed) night.passed = job.passed.map((p) => ({ number: p.number, kind: p.kind, target: p.target, new_num: p.new_num ?? null }));
      // (a) the moderator's run: a night waiting for it with nobody holding its lock and a quiet log is a dead run.
      if (job?.status === "processing" && opts.restart) {
        const mlock = join(opts.stateDir, `${opts.slug}.lock`);
        let alive = false;
        try { const pid = Number(readFileSync(mlock, "utf8").trim()); process.kill(pid, 0); alive = true; } catch (e) { alive = e.code === "EPERM"; }
        const waited = opts.now() - Date.parse(job.locked_at ?? 0);
        const lastRestart = Date.parse(night.restarts?.at(-1) ?? 0) || 0;
        // The cap limits STARTS only: two identical deaths at the cap (restarts 5 and 6) still go to the fixer (Codex on #227).
        if (!alive && waited > 6 * 60_000 && opts.now() - lastRestart > 10 * 60_000 && !night.restart_halt && (repeatedDeath(night.restart_runs) || (night.restarts?.length ?? 0) < RESTART_CAP)) {
          // A restart that died the same way as the one before it (same exit code, same first error line) is a fault in the moderator's own code, which a third start would
          // meet again (night 9, 2026-12-03: three restarts, three exit 13): no more starts, and the fault goes to the fixer.
          const twice = repeatedDeath(night.restart_runs);
          if (twice) {
            night.restart_halt = { at: new Date(opts.now()).toISOString(), restarts: night.restarts?.length ?? 0, code: twice.code, line: twice.line };
            log({ event: "moderator_death_repeated", day: locked, code: twice.code, line: twice.line });
            try { night.restart_halt.fix = await (opts.fixDeath ?? defaultFixDeath)({ opts, day: locked, death: twice, log }); }
            catch (e) { night.restart_halt.fix = { fixed: false, why: `the fixer could not run: ${clip(e?.message || e, 200)}` }; }
            did.push(`the moderator died the same way on two restarts (exit ${twice.code}): not started again, sent to the fixer`);
          } else {
            const ran = (opts.startModerator ?? (() => startModeratorRun(opts)))();
            (night.restarts ??= []).push(new Date(opts.now()).toISOString());
            (night.restart_runs ??= []).push({ at: night.restarts.at(-1), ...(ran && typeof ran === "object" ? { log: ran.log ?? null, exit: ran.exit ?? null } : {}) });
            did.push("restarted the moderator"); log({ event: "moderator_restarted", day: locked });
          }
          save();
        }
      }
      // (b) the board: an error that names a rule's night hook means the night's proposals are already enacted (the board step runs after them), so a new
      //     deploy cannot un-match the claim. One fix per rule and error a night.
      const err = nightNow?.last_error ?? null;
      if (err && /\(night\) failed|the board/.test(err)) {
        const k = clip(err, 120);
        if (!(night.board ?? []).some((b) => b.key === k)) {
          const r = await boardFix(opts, locked, err, log);
          (night.board ??= []).push({ key: k, ...r });
          did.push(r.fixed ? `fixed rule ${r.rule} for the board` : `board error not fixed: ${r.why ?? ""}`);
          save();
          if (!r.fixed && (r.platform || r.needsPlatform)) await startPlatform(night, locked, r.rule ? { kind: "night_rule", rule: r.rule, error: r.error, needsPlatform: r.needsPlatform } : { kind: "board", error: err }, "board");
        }
      }
      // (c) a claim whose deploy is not live after 15 minutes: say so once, with what the checks say about the head.
      if (job?.status === "deploying" && job.deploy_live === false) {
        // Timed per claimed commit: a night's second round (the builds its payments paid after the points, src/lib/day.ts payAfterPoints) is a deploy of its own.
        if ((night.deploying_sha ?? job.commit_sha) !== job.commit_sha || !night.deploying_since) night.deploying_since = new Date(opts.now()).toISOString();
        night.deploying_sha = job.commit_sha;
        // A deploy fix that is published but whose claim did not move (the route answered something else): asked again.
        for (let i = 0; i < (night.deploy_fixes ?? []).length; i++) {
          const f = night.deploy_fixes[i];
          if (f.publish?.published && !f.reclaimed && (f.reclaim_tries ?? 0) < RECLAIM_TRIES && job.commit_sha !== f.publish.sha) { night.deploy_fixes[i] = await reclaim(opts, locked, f, log); did.push(night.deploy_fixes[i].reclaimed ? "moved the claim to the deploy fix" : `the claim did not move (${night.deploy_fixes[i].reclaim_status})`); save(); }
        }
        // The build of the claimed night, read from the Worker's builds once the deploy has had DEPLOY_CHECK_MIN minutes: a failed one is fixed (deployFix), each build once.
        if (opts.publish && opts.builds && opts.now() - Date.parse(night.deploying_since) > DEPLOY_CHECK_MIN * 60_000 && (night.deploy_fixes?.length ?? 0) < DEPLOY_FIXES) {
          let b = null;
          try { b = await opts.builds({ since: job.locked_at ?? night.deploying_since }); } catch (e) { log({ event: "builds_unread", day: locked, error: clip(e?.message || e, 200) }); }
          if (b?.state === "failed" && !(night.deploy_fixes ?? []).some((x) => x.build === b.id)) {
            log({ event: "deploy_build_failed", day: locked, build: b.id, error: clip(b.log, 400) });
            const r = await deployFix(opts, locked, job, b, log);
            (night.deploy_fixes ??= []).push(r);
            did.push(r.fixed ? `fixed the failed deploy (${r.publish?.tag ?? "not published"})${r.reclaimed ? " and moved the claim to it" : "; the claim has NOT moved"}` : r.retriggered ? "the deploy's build failed with a game that passes here: started again" : `the deploy's build failed and is not fixed: ${clip(r.why, 120)}`);
            save();
          }
        }
        if (opts.now() - Date.parse(night.deploying_since) > 15 * 60_000 && !night.deploy_slow) { night.deploy_slow = new Date(opts.now()).toISOString(); did.push("deploy not live after 15 minutes"); log({ event: "deploy_slow", day: locked }); }
      }
      save();
    } else {
      const today = Number(game?.day) || 0;
      // The dry run for tonight (the night of the day now open).
      if (today > 0 && (opts.dryNow || between(hhmm, opts.dryFrom ?? DRY_FROM, opts.dryUntil ?? DRY_UNTIL)) && !N(today).dry?.ok && (N(today).dry_tries ?? 0) < 4) {
        N(today).dry_tries = (N(today).dry_tries ?? 0) + 1; save();
        const prev = N(today).dry;
        // By the clock: a dry run asked for by hand (--dry-now) outside the evening has no night to keep clear of.
        const evening = between(hhmm, opts.dryFrom ?? DRY_FROM, DRY_PUBLISH_STOP);
        const d = await dryRun({ ...opts, ...(evening ? { fixUntil: opts.fixUntil ?? msAtLocal(opts.now(), opts.tz, DRY_FIX_STOP), publishUntil: opts.publishUntil ?? msAtLocal(opts.now(), opts.tz, DRY_PUBLISH_STOP) } : {}) }, today, log);
        N(today).dry = { ...d, found: [...(prev?.found ?? []), ...d.found], fixes: [...(prev?.fixes ?? []), ...d.fixes] };
        did.push(d.ok ? `dry run green${d.fixes.length ? ` after ${d.fixes.length} fix(es)` : ""}` : `dry run: ${d.left.length} problem(s) left`);
        save();
        // What the game's fixer says only the platform can give: a platform fix, started while the evening still has room for it (not past DRY_FIX_STOP).
        const np = d.left.find((p) => p.needsPlatform);
        if (np && (!evening || opts.now() < (opts.fixUntil ?? msAtLocal(opts.now(), opts.tz, DRY_FIX_STOP)))) await startPlatform(N(today), today, np, "dry");
      }
      // Last night: verify, carry, report.
      const last = processed.map((d) => d.n).sort((a, b) => b - a)[0];
      if (last && (st.nights[last] || opts.reportNow)) {
        const night = N(last);
        night.closed ??= processed.find((d) => d.n === last)?.status === "done" ? "the day closed" : "the day TIMED OUT";
        if (!night.verify) {
          // From the lock the Worker reported. Without it (a night this supervisor never saw locked with a job) the window is the wider of the first sighting and the
          // last 12 hours: a first sighting is not the start, and a verification of a partial window is cached for good.
          const since = night.locked_at ?? new Date(Math.min(night.started ? Date.parse(night.started) : Infinity, opts.now() - 12 * 3600_000)).toISOString();
          const nl = nightItems(join(opts.stateDir, `${opts.slug}.night.jsonl`), since);
          night.moderator_errors = nl.errors; night.pre_claim = nl.pre_claim; night.refusals = nl.refusals;
          const work = mkdtempSync(join(tmpdir(), `supervisor-${opts.slug}-`));
          try { const dir = cloneGame(opts, work); settleItems(nl.items, pend.body.not_applied, processed.find((d) => d.n === last)?.status, processed.find((d) => d.n === last)?.built); for (const it of nl.items) if (it.applied && it.commit && !it.rules) it.rules = rulesOfCommit(dir, it.commit); }
          finally { if (work.startsWith(tmpdir())) rmSync(work, { recursive: true, force: true }); }
          night.verify = await verify(opts, last, nl.items, log);
          did.push(`verified night ${last}`); save();
        }
        if (opts.carry && !night.carried && (night.carry_tries ?? 0) < 6) {
          // Last night's: those of its ballot, and those the night's own log says it tried and did not apply (a carried proposal keeps the day of the ballot it passed
          // on, src/lib/carry.js, so one that runs out of time a second night is not "day === last").
          const tried = new Set((night.verify?.items ?? []).filter((it) => !it.applied && /^P\d+$/.test(it.id ?? "")).map((it) => Number(it.id.slice(1))));
          const numbers = (pend.body.not_applied ?? []).filter((q) => (q.day === last || tried.has(q.number))).map((q) => q.number);
          // Nothing to carry is final only from the report hour: before it the Worker's list may still be changing, and an empty answer cached early is never asked again.
          if (!numbers.length) { if (opts.reportNow || hhmm >= (opts.reportAt ?? REPORT_AT)) { night.carried = []; save(); } }
          else {
            // Done only when the site says so: an answer that is not 200 is tried again on the next ticks (6 at most), and the report says what was not carried.
            night.carry_tries = (night.carry_tries ?? 0) + 1;
            const c = await api(opts, "POST", "carry", { numbers, apply: true });
            if (c.status === 200) night.carried = numbers.map((x) => `P${x}`); else night.carry_failed = { numbers: numbers.map((x) => `P${x}`), status: c.status };
            log({ event: "carried", day: last, numbers, status: c.status }); did.push(c.status === 200 ? `carried ${numbers.length}` : `the carry answered ${c.status}`);
          }
          save();
        }
        if (!night.report && (opts.reportNow || hhmm >= (opts.reportAt ?? REPORT_AT)) && hhmm < DRY_FROM) {
          const gaps = night.started ? tickGaps(opts, night.started, night.verify?.at ?? new Date(opts.now()).toISOString()) : [];
          const text = reportText(opts.slug, last, night, gaps);
          mkdirSync(opts.notifyDir, { recursive: true });
          const p = join(opts.notifyDir, `${new Date(opts.now()).toISOString().slice(0, 10)}-promptocracy-night-report-day-${last}.md`);
          writeFileSync(p, `# Promptocracy ${opts.slug}: night ${last}\n\n${text}\n`);
          night.report = p; did.push("wrote the morning report"); save();
        }
      }
    }
    log({ event: "tick", hhmm, locked, did });
    return { status: "ok", did };
  } catch (e) {
    log({ event: "tick", failed: clip(e?.stack || e?.message || e, 600) });
    return { status: "failed", error: String(e?.message || e), did };
  } finally { rmSync(lock, { force: true }); }
}

/** 0 when the last closed night has its report (or it is not yet due); 1 with one line otherwise. For Chalant's heartbeat. @rule 107.6 */
export function status(o, nowMs = Date.now()) {
  const st = readState(o);
  const nights = Object.keys(st.nights).map(Number).sort((a, b) => b - a);
  let last = null;
  try { last = readFileSync(logPath(o), "utf8").trim().split("\n").map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter((e) => e?.event === "tick").at(-1)?.at ?? null; } catch { /* never ran */ }
  if (!last || nowMs - Date.parse(last) > 30 * 60_000) return { ok: false, line: `the night supervisor has not ticked since ${last ?? "ever"}` };
  const closed = nights.find((n) => st.nights[n].closed);
  if (closed && !st.nights[closed].report && localTime(nowMs, o.tz ?? "America/Los_Angeles") >= "06:30") return { ok: false, line: `night ${closed} has no morning report` };
  return { ok: true, line: `last tick ${last}` };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  const opt = (k, d = null) => (args.includes(k) ? args[args.indexOf(k) + 1] : d);
  const slug = opt("--slug");
  if (!slug) { console.error("usage: supervisor.mjs --slug <game> (--tick [--[no-]publish] [--[no-]restart] [--[no-]carry] [--[no-]platform] [--dry-now] [--report-now] | --status | --sim)"); process.exit(2); }
  const chalant = join(homedir(), "chalantbot");
  const stateDir = process.env.MODERATOR_STATE_DIR || join(chalant, "logs", "promptocracy-moderator");
  let tz = "America/Los_Angeles";
  try { tz = JSON.parse(readFileSync(join(stateDir, "register.json"), "utf8")).games?.[slug]?.time_zone ?? tz; } catch { /* no register: the default */ }
  if (args.includes("--status")) { const s = status({ slug, stateDir, tz }); console.log(s.line); process.exit(s.ok ? 0 : 1); }
  const api0 = process.env.PROMPTOCRACY_API || "https://promptocracy.us";
  const entry = JSON.parse(readFileSync(join(ROOT, "games.manifest.json"), "utf8")).games?.[slug], repo = entry?.repo;
  const repoUrl = process.env[`PROMPTOCRACY_GAME_REPO_${slug.toUpperCase().replace(/-/g, "_")}`] || (repo && `https://github.com/${repo}.git`);
  if (args.includes("--sim")) {
    // The simulation alone, on the live board and the game's main: reads only (a clone and three GETs).
    const work = mkdtempSync(join(tmpdir(), `supervisor-${slug}-`));
    try { const dir = join(work, "game"); execFileSync("git", ["clone", "-q", "--branch", "main", "--", repoUrl, dir], { timeout: 120_000 }); const d = detect({ dir, state: await stateFromPublic({ api: api0, slug }), seeds: Number(opt("--seeds", SEEDS)) }); console.log(d.problems.length ? d.problems.map((p) => `${p.kind}${p.rule ? ` rule ${p.rule}` : ""}: ${clip(errorSummary(p.error), 300)}${p.seeds ? ` (${p.seeds} of ${p.of})` : ""}`).join("\n") : `green: ${simSummary(d.sim)}; checks ${d.check.out}`); process.exit(d.problems.length ? 1 : 0); }
    finally { if (work.startsWith(tmpdir())) rmSync(work, { recursive: true, force: true }); }
  }
  const token = process.env[`PROMPTOCRACY_MODERATOR_TOKEN_${slug.toUpperCase().replace(/-/g, "_")}`];
  if (!token) { console.error("supervisor: no moderator token for this game in the environment"); process.exit(2); }
  const r = await tick({ slug, api: api0, token, repoUrl, stateDir, tz, notifyDir: process.env.MODERATOR_NOTIFY_DIR || join(chalant, "_notifications"),
    ...flagsFor(args, entry), dryNow: args.includes("--dry-now"), launcher: join(HERE, "run.sh"),
    // The real forge, builds reader and checkout update exist only here: a tick called from a test has none.
    forge: ghForge(entry?.platform_repo ?? PLATFORM_REPO), platformRepoUrl: process.env.PROMPTOCRACY_PLATFORM_REPO || `https://github.com/${entry?.platform_repo ?? PLATFORM_REPO}.git`, updateCheckout: () => updateCheckout(ROOT),
    ...(process.env.CLOUDFLARE_WORKERS_TOKEN && process.env.CLOUDFLARE_ACCOUNT_ID ? { builds: workerBuilds() } : {}), reportNow: args.includes("--report-now"), seeds: Number(opt("--seeds", SEEDS)) });
  console.log(JSON.stringify({ at: new Date().toISOString(), slug, ...r }));
  process.exit(r.status === "failed" ? 1 : 0);
}
