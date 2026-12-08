// The night supervisor's fault suite (moderator/supervisor.mjs, moderator/night-sim.mjs). Each case injects ONE fault into a scratch copy of a fixture game (its own
// git repo with a local bare remote, in a temp folder), then lets the supervisor detect it, fix it and run the detector again. What is real: the engine's night
// (createBoard, the rules' night hooks), the bundler's checks and the game's tests, the guards, git, the tick. What is scripted: the fixer (a function standing in for
// `claude -p`, so the suite needs no model), the site (a function standing in for fetch) and the deploy trigger. Nothing here can reach the live game.
//   node moderator/supervisor.test.mjs [--only <substring>]
import { spawnSync } from "node:child_process";
import { appendFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { RESULT_FILE, ROOT, checkGame, commitRuleHistory, git } from "./process-day.mjs";
import { checkTree } from "../scripts/bundle-games.mjs";
import { makersOf, ownAttrProblems } from "../src/lib/catalog.js";
import { actionVerdict, nightStateFor, simActions, simNight, stateFromModerator, stateFromPages } from "./night-sim.mjs";
import { BOARD_KEYS, LIGHT_KEYS, NIGHT_KEYS } from "./sim-contexts.mjs";
import { waitsFor, deployFix, dryRun, deathOf, firstErrorLine, launcherCheck, repeatedDeath, RESTART_CAP, settleItems } from "./supervisor.mjs";
import { PLATFORM_BUDGET_MIN, appliedGuard, buildLogError, fixPlatform, platformDiffProblem, platformPathProblem, platformStep, rollupState, workerBuilds } from "./night-platform.mjs";
import { PRE_CLAIM_MIN_LEFT_MS, DEPLOY_TRIES, flagsFor, msAtLocal, boardFix, catalogProblem, detect, fixLoop, inertFlags, localTime, mayChange, nightItems, preClaimWith, publish, readState, reportText, simGuard, status, tick, tickGaps, verify } from "./supervisor.mjs";
import * as SUP from "./supervisor.mjs";
import { island } from "../src/engine/testing.js";
import { DEADLINE_REASON } from "../src/lib/votes.js";

let pass = 0, fail = 0;
const check = (name, ok, detail = "") => { if (ok) pass++; else { fail++; console.log(`FAIL ${name}${detail ? `\n     ${String(detail).slice(0, 700)}` : ""}`); } };
const only = process.argv.includes("--only") ? process.argv[process.argv.indexOf("--only") + 1].toLowerCase() : null;
const TMP = realpathSync(mkdtempSync(join(tmpdir(), "supervisor-test-")));
check("guard: the test's folders are not under ~/chalantbot", !TMP.startsWith(join(realpathSync(homedir()), "chalantbot")), TMP);
const SEEDS = 20, SLUG = "warmed";
const FIXTURE = join(ROOT, "tests", "fixtures", "games", "warmed");

// A board for the fixture game: two living players (one hurt, so 710 heals), no creatures yet.
const STATE = { day: 3, tiles: island(8).map((t) => ({ ...t, entry: null })), creatures: [], structures: [],
  players: [{ ref: "ana", color: "teal", score: 0, x: 0, y: 0, z: 0, hearts: 1, state: "living", deadDay: null, items: {} }, { ref: "ben", color: "red", score: 0, x: 2, y: 1, z: 0, hearts: 3, state: "living", deadDay: null, items: {} }] };

let seq = 0;
/** A scratch game: {dir (a clone, origin = a local bare repo), bare}. */
function scratch(name) {
  const base = join(TMP, `${++seq}-${name}`), seed = join(base, "seed"), bare = join(base, "origin.git"), dir = join(base, "game");
  mkdirSync(base, { recursive: true });
  cpSync(FIXTURE, seed, { recursive: true });
  git(["init", "-q", "-b", "main"], seed); git(["add", "-A"], seed); git(["commit", "-q", "-m", "the game"], seed);
  git(["tag", "day-2"], seed);
  git(["clone", "-q", "--bare", seed, bare], base);
  git(["clone", "-q", bare, dir], base);
  return { dir, bare };
}
const edit = (dir, f, fn) => writeFileSync(join(dir, f), fn(readFileSync(join(dir, f), "utf8")));
const commit = (dir, msg) => { git(["add", "-A"], dir); git(["commit", "-q", "-m", msg], dir); };
/** A scripted fixer: `steps` is what each call does to the copy, in order ({edit: [[file, fn]], result} or "timeout"). */
function fixer(steps) {
  const calls = [];
  const model = async ({ prompt, cwd }) => {
    const step = steps[Math.min(calls.length, steps.length - 1)];
    calls.push({ prompt });
    if (step === "timeout") return { ok: false, timedOut: true, out: "" };
    for (const [f, fn] of step.edit ?? []) edit(cwd, f, fn);
    for (const [f, text] of step.write ?? []) writeFileSync(join(cwd, f), text);
    writeFileSync(join(cwd, RESULT_FILE), JSON.stringify(step.result ?? { fixed: true, what: "The rule's code was corrected." }));
    return { ok: true, timedOut: false, out: "" };
  };
  return { model, calls };
}
const run = async (name, fn) => { if (only && !name.toLowerCase().includes(only)) return; try { await fn(); } catch (e) { check(`${name}: ran`, false, e?.stack || e); } };

// The faults, as edits of the fixture.
const GOOD_710 = "    const weakest = living.reduce((a, b) => (b.hearts < a.hearts ? b : a));";
const THROWS_710 = "    const list = ctx.rng() < 0.4 ? [] : living;   // INJECTED: an empty list on some draws\n    const weakest = list.reduce((a, b) => (b.hearts < a.hearts ? b : a));";
const SWALLOW_710 = "    let weakest;\n    try { const list = ctx.rng() < 0.4 ? [] : living; weakest = list.reduce((a, b) => (b.hearts < a.hearts ? b : a)); } catch { return []; }";
const REFUSED_710 = "    return [effects.heal(weakest.ref, 2), { type: \"champion\", player: weakest.ref, reason: \"injected\" } as any];";
const GOOD_RETURN_710 = "    return [effects.heal(weakest.ref, 2)];";

await run("baseline", async () => {
  const g = scratch("baseline");
  const d = detect({ dir: g.dir, state: STATE, seeds: SEEDS });
  check("baseline: the fixture game has no problems", d.problems.length === 0, JSON.stringify(d.problems));
  check("baseline: 710 heals and 712 places on every simulated night", d.sim.rules[710].effects.heal === SEEDS && d.sim.rules[712].effects.place === SEEDS, JSON.stringify(d.sim.rules[710].effects));
});

await run("fault 1: a night rule that throws", async () => {
  const g = scratch("throws");
  edit(g.dir, "rules/710.ts", (s) => s.replace(GOOD_710, THROWS_710)); commit(g.dir, "inject: 710 throws on some draws");
  const d = detect({ dir: g.dir, state: STATE, seeds: SEEDS });
  const p = d.problems.find((x) => x.kind === "night_rule");
  check("throws: detected as rule 710's night hook, on some seeds and not all", p?.rule === 710 && p.seeds > 0 && p.seeds < SEEDS && d.problems.length === 1, JSON.stringify(d.problems));
  check("throws: the other night rules still ran on the seeds where 710 failed (each seed names every failing rule)", d.sim.rules[712].effects.place === SEEDS);
  // Round 1: the fixer hides the failure (try/catch, return nothing). Round 2: it fixes the cause.
  const f = fixer([{ edit: [["rules/710.ts", (s) => s.replace(THROWS_710, SWALLOW_710)]] }, { edit: [["rules/710.ts", (s) => s.replace(THROWS_710, GOOD_710)]], result: { fixed: true, what: "Rule 710 indexed an empty list on some nights; it reads the living players again." } }]);
  const logs = [];
  const r = await fixLoop({ dir: g.dir, state: STATE, seeds: SEEDS, label: "test", model: f.model, log: (e) => logs.push(e) });
  check("throws: a fix that swallows the error is refused by the simulation guard", logs.some((e) => e.event === "fix_attempt" && !e.ok && /hiding the failure is not a fix|does something different/.test(e.why)), JSON.stringify(logs.filter((e) => e.event === "fix_attempt")));
  check("throws: the second attempt is told why the first was thrown away", /thrown away/.test(f.calls[1]?.prompt ?? "") && /hiding the failure|different/.test(f.calls[1]?.prompt ?? ""));
  check("throws: fixed on the second attempt, committed, and the night is green on every seed", r.ok && r.fixes.length === 1 && r.fixes[0].attempts === 2 && r.left.length === 0, JSON.stringify({ ok: r.ok, fixes: r.fixes, left: r.left }));
  check("throws: the commit touches only the rule's file and carries the Night-Fix trailer", git(["show", "--name-only", "--format=%B", "HEAD"], g.dir).includes("Night-Fix: 710") && git(["show", "--name-only", "--format=", "HEAD"], g.dir).trim() === "rules/710.ts");
  check("throws: the fixer was given the rule's voted words and the failure", /710\.2/.test(f.calls[0].prompt) && /fails_in/.test(f.calls[0].prompt) && /rules\/710\.ts/.test(f.calls[0].prompt));
});

await run("fault 2: a rule that returns a refused effect", async () => {
  const g = scratch("refused");
  edit(g.dir, "rules/710.ts", (s) => s.replace(GOOD_RETURN_710, REFUSED_710)); commit(g.dir, "inject: 710 returns an effect the night refuses");
  const d = detect({ dir: g.dir, state: STATE, seeds: SEEDS });
  const p = d.problems.find((x) => x.kind === "night_rule");
  check("refused: detected on every seed, as rule 710", p?.rule === 710 && p.seeds === SEEDS, JSON.stringify(d.problems.map((x) => [x.kind, x.rule, x.seeds, String(x.error).slice(0, 120)])));
  // The fixer first edits a file it may not (another rule), then does it right.
  const f = fixer([{ edit: [["rules/710.ts", (s) => s.replace(REFUSED_710, GOOD_RETURN_710)], ["rules/712.ts", (s) => `${s}\n// touched\n`]] }, { edit: [["rules/710.ts", (s) => s.replace(REFUSED_710, GOOD_RETURN_710)]] }]);
  const logs = [];
  const r = await fixLoop({ dir: g.dir, state: STATE, seeds: SEEDS, model: f.model, log: (e) => logs.push(e) });
  check("refused: a fix that touches another rule's file is thrown away whole", logs.some((e) => e.event === "fix_attempt" && /may change only/.test(e.why)) && !git(["log", "--format=%s"], g.dir).includes("touched"));
  check("refused: fixed, and 710 heals on every seed again", r.ok && r.sim.rules[710].effects.heal === SEEDS, JSON.stringify(r.left));
});

await run("fault 3: a game test that fails", async () => {
  const g = scratch("test-fails");
  const BAD = '\ntest("710: injected, fails", () => { assert.equal(1, 2); });\n';
  edit(g.dir, "rules/710.test.ts", (s) => s + BAD); commit(g.dir, "inject: a failing test");
  const d = detect({ dir: g.dir, state: STATE, seeds: SEEDS });
  check("test fails: detected by the checks, naming the file", d.problems.length === 1 && d.problems[0].kind === "check" && mayChange(d.problems[0]).includes("rules/710.test.ts"), JSON.stringify(d.problems).slice(0, 500));
  const f = fixer([{ edit: [["rules/710.test.ts", (s) => s.replace(BAD, "")]] }]);
  const r = await fixLoop({ dir: g.dir, state: STATE, seeds: SEEDS, model: f.model });
  check("test fails: fixed in one attempt and the checks are green", r.ok && r.fixes[0]?.attempts === 1, JSON.stringify(r.left));
});

await run("fault 3b: a failing game test the fixer gives up on (the night report must not list TAP comment lines as failures)", async () => {
  const g = scratch("test-fails-left");
  edit(g.dir, "rules/710.test.ts", (s) => s + '\ntest("710: injected, fails", () => { assert.equal(1, 2); });\n'); commit(g.dir, "inject: a failing test");
  const f = fixer([{ result: { fixed: false, why: "it needs the platform" } }]);
  const logs = [];
  const r = await fixLoop({ dir: g.dir, state: STATE, seeds: SEEDS, model: f.model, attempts: 1, log: (e) => logs.push(e) });
  const errs = [...r.found, ...r.left, ...logs.filter((e) => e.event === "problem")].map((x) => x.error);
  check("tap lines: a failing test is still a problem the fixer is asked about", r.ok === false && r.left.length === 1 && r.left[0].kind === "check", JSON.stringify(r.left).slice(0, 400));
  check("tap lines: no found/left/log error is a TAP comment line", errs.length >= 3 && errs.every((e) => !/^\s*#/.test(e)), JSON.stringify(errs));
  check("tap lines: the error names what failed", /injected, fails|not ok|AssertionError|1 !== 2|Expected values/i.test(r.left[0]?.error), JSON.stringify(r.left[0]?.error));
  const rep = reportText("g", 3, { closed: "the day closed", dry: { found: r.found, fixes: [], left: r.left }, verify: { live: true, items: [] } });
  check("tap lines: the morning report lists no `# ...` line in Caught overnight or NOT fixed", !/^- .*: # /m.test(rep) && /## NOT fixed/.test(rep), rep.slice(0, 600));
});

// Night 11 (rickshaw-1, 2026-12): the check failed and the report said only "# duration_ms 11.803459", the last line of node's TAP summary. The tail below is that output's shape.
const NIGHT_11_CHECK = `rickshaw-1 supervisor: the game's tests fail against this engine:
== rules/208.test.ts
TAP version 13
# Subtest: 208: the newsletter
not ok 1 - 208: the newsletter
  ---
  duration_ms: 0.5
  type: 'test'
  failureType: 'testCodeFailure'
  error: 'effects.newsletter is not a function'
  code: 'ERR_TEST_FAILURE'
  ...
1..1
# tests 1
# suites 0
# pass 0
# fail 1
# cancelled 0
# skipped 0
# todo 0
# duration_ms 11.803459`;
check("tap lines: errorSummary skips the TAP summary and names the failing test and its error", /newsletter/.test(SUP.errorSummary?.(NIGHT_11_CHECK)) && !/^#/.test(SUP.errorSummary?.(NIGHT_11_CHECK)), String(SUP.errorSummary?.(NIGHT_11_CHECK)));
check("tap lines: two runs of the same failure give the same summary (the give-up key must not move with the timings)", SUP.errorSummary?.(NIGHT_11_CHECK) === SUP.errorSummary?.(NIGHT_11_CHECK.replace("11.803459", "13.170667")));
check("tap lines: other errors keep their last line", SUP.errorSummary?.("x\nrule 208 (night) failed: effects.newsletter is not a function") === "rule 208 (night) failed: effects.newsletter is not a function" && SUP.errorSummary?.("only # comment lines\n# tests 1\n# duration_ms 3") !== "# duration_ms 3");

await run("fault 4: a bundler lint failure (dynamic import in a test file)", async () => {
  const g = scratch("lint");
  const BAD = '\nconst fs = await import("node:fs");\n';
  edit(g.dir, "rules/710.test.ts", (s) => s + BAD); commit(g.dir, "inject: a dynamic import in a test (the day-8.8 hand commit)");
  const d = detect({ dir: g.dir, state: STATE, seeds: SEEDS });
  check("lint: detected by the checks before any deploy", d.problems.some((p) => p.kind === "check" && /lint|import/i.test(p.error)), JSON.stringify(d.problems).slice(0, 500));
  const f = fixer([{ edit: [["rules/710.test.ts", (s) => s.replace(BAD, "")]] }]);
  const r = await fixLoop({ dir: g.dir, state: STATE, seeds: SEEDS, model: f.model });
  check("lint: fixed and green", r.ok && r.fixes.length === 1, JSON.stringify(r.left));
});

await run("fault 5: a rules-history mismatch", async () => {
  const g = scratch("history");
  commitRuleHistory(g.dir);
  check("history: current after it is generated", detect({ dir: g.dir, state: STATE, seeds: SEEDS }).problems.length === 0);
  edit(g.dir, "RULES.md", (s) => s.replace("**712.1** Each night a Shade", "**712.1** Every night a Shade")); commit(g.dir, "inject: a hand change to RULES.md with no history commit");
  const d = detect({ dir: g.dir, state: STATE, seeds: SEEDS });
  check("history: detected", d.problems.some((p) => p.kind === "history"), JSON.stringify(d.problems).slice(0, 400));
  const f = fixer([{ result: { fixed: false, why: "the model must not be asked" } }]);
  const r = await fixLoop({ dir: g.dir, state: STATE, seeds: SEEDS, model: f.model });
  check("history: fixed by code (no model call), in its own commit", r.fixes.some((x) => x.kind === "history") && f.calls.length === 0 && /^Rule history/.test(git(["log", "-1", "--format=%s"], g.dir)), JSON.stringify(r));
  check("history: nothing left that names the history", !r.left.some((p) => p.kind === "history"));
});

await run("fault 9: a catalog entry with a required attribute missing or wrong", async () => {
  // What the platform enforces of an entry is that an attribute it carries is of the type its rule defines; an attribute that is simply absent is NOT refused
  // (five live Rickshaw items lack `acquired` and work). So the fault the checks can catch is the wrong value; the absent yes/no flag is the report's `inert` line.
  const g = scratch("catalog");
  edit(g.dir, "catalog.json", (s) => { const c = JSON.parse(s); c.find((e) => e.id === "C1").attrs.hearts = "three"; return JSON.stringify(c, null, 1) + "\n"; }); commit(g.dir, "inject: the Blob's hearts are not a number");
  const d = detect({ dir: g.dir, state: STATE, seeds: SEEDS });
  check("catalog: detected by the checks", d.problems.some((p) => p.kind === "check" && /hearts|C1|Blob/i.test(p.error)), JSON.stringify(d.problems).slice(0, 600));
  const good = (s) => { const c = JSON.parse(s); c.find((e) => e.id === "C1").attrs.hearts = 3; return JSON.stringify(c, null, 1) + "\n"; };
  const addEntry = (s) => { const c = JSON.parse(good(s)); c.push({ id: "C9", kind: "creature", name: "Extra", attrs: { temper: "hostile", hearts: 1 } }); return JSON.stringify(c, null, 1) + "\n"; };
  const f = fixer([{ edit: [["catalog.json", addEntry]] }, { edit: [["catalog.json", good]] }]);
  const logs = [];
  const r = await fixLoop({ dir: g.dir, state: STATE, seeds: SEEDS, model: f.model, log: (e) => logs.push(e) });
  check("catalog: a fix that adds an entry is refused", logs.some((e) => e.event === "fix_attempt" && /may not add or remove a catalog entry/.test(e.why)), JSON.stringify(logs.filter((e) => e.event === "fix_attempt")));
  check("catalog: fixed by correcting the attribute", r.ok && r.fixes.length >= 1, JSON.stringify(r.left));
  check("catalogProblem: attrs only", catalogProblem('[{"id":"a","attrs":{}}]', '[{"id":"a","attrs":{"x":1}}]') === null && catalogProblem('[{"id":"a","name":"A","attrs":{}}]', '[{"id":"a","name":"B","attrs":{}}]') !== null);
  check("inertFlags: a yes/no attribute that defaults to No and that no entry sets is named (the rule that reads it has nothing to act on)",
    inertFlags('export const attributes = [\n  { key: "stinky", type: "yesno", kinds: ["tile"], missing: "No", meaning: "x" },\n  { key: "lit", type: "yesno", kinds: ["item"], missing: "Yes", meaning: "y" },\n];', [{ id: "T1", attrs: {} }]).join() === "stinky"
    && inertFlags('{ key: "stinky", type: "yesno", kinds: ["tile"], missing: "No", meaning: "x" }', [{ id: "T2", attrs: { stinky: true } }]).length === 0);
});

await run("unfixable: the fixer times out, then says it needs the platform", async () => {
  const g = scratch("unfixable");
  edit(g.dir, "rules/710.ts", (s) => s.replace(GOOD_RETURN_710, REFUSED_710)); commit(g.dir, "inject");
  const head = git(["rev-parse", "HEAD"], g.dir).trim();
  const f = fixer(["timeout", { result: { fixed: false, needs_platform: "A night rule needs to be able to name a champion." } }]);
  const logs = [];
  const r = await fixLoop({ dir: g.dir, state: STATE, seeds: SEEDS, model: f.model, log: (e) => logs.push(e) });
  const ix = (ev) => logs.findIndex((e) => e.event === ev);
  check("unfixable: a model timeout is one attempt, not the end (the fixer is called again for the same problem)", f.calls.length >= 2 && ix("fix_attempt") >= 0 && /timed out/.test(logs[ix("fix_attempt")].why) && ix("fix_declined") > ix("fix_attempt"), JSON.stringify(logs).slice(0, 600));
  check("unfixable: reported as not fixed, with what the platform would need, and nothing committed", !r.ok && r.fixes.length === 0 && r.left[0]?.needsPlatform && git(["rev-parse", "HEAD"], g.dir).trim() === head && git(["status", "--porcelain"], g.dir).trim() === "", JSON.stringify(r.left));
  check("unfixable: the loop does not try the same problem twice", logs.filter((e) => e.event === "problem").length === new Set(logs.filter((e) => e.event === "problem").map((e) => `${e.kind}:${e.rule}:${e.error}`)).size);
});

// ---- the site, scripted --------------------------------------------------------------------------------------------
function site(pending, { rules = null, postStatus = null } = {}) {
  const posts = [];
  const fetchImpl = async (url, init = {}) => {
    const u = new URL(url), path = u.pathname;
    const json = (body, status = 200) => ({ status, ok: status === 200, json: async () => body, text: async () => (typeof body === "string" ? body : JSON.stringify(body)) });
    if (path.endsWith("/api/moderator/pending")) return json(typeof pending === "function" ? pending() : pending);
    if (path.endsWith("/api/rules")) return json(rules ?? "");
    if (init.method === "POST") { posts.push({ path: path.split("/api/moderator/")[1], body: JSON.parse(init.body) }); const st = postStatus?.(posts.at(-1).path, posts.length) ?? 200; return json(st === 200 ? { ok: true } : { error: "no" }, st); }
    return json({}, 404);
  };
  return { fetchImpl, posts };
}
const at = (hhmm, day = "2026-12-03") => Date.parse(`${day}T${hhmm}:00-08:00`);
const base = (g, extra = {}) => ({ slug: SLUG, api: "http://site.invalid", token: "tok-test", repoUrl: g.bare, stateDir: join(g.dir, "..", "state"), notifyDir: join(g.dir, "..", "notify"), tz: "America/Los_Angeles", state: STATE, seeds: SEEDS, sleep: async () => {}, ...extra });

await run("fault 7: a deploy that fails", async () => {
  const g = scratch("deploy");
  edit(g.dir, "rules/710.ts", (s) => `${s}\n// a fix\n`); commit(g.dir, "Night fix: a stand-in");
  const s = site({});
  let n = 0; const deploys = [];
  const deploy = async (d) => { deploys.push(d); if (++n <= 2) throw new Error("the deploy trigger answered 503"); return true; };
  const off = await publish({ dir: g.dir, opts: base(g, { fetchImpl: s.fetchImpl, deploy }), fixes: [{ rule: 710, what: "x" }] });
  check("deploy: without --publish nothing is pushed, tagged or deployed", off.published === false && deploys.length === 0 && !git(["ls-remote", "--tags", g.bare], g.dir).includes("day-2.1"));
  const r = await publish({ dir: g.dir, opts: base(g, { fetchImpl: s.fetchImpl, deploy, publish: true }), fixes: [{ rule: 710, what: "Rule 710 was corrected." }] });
  check("deploy: the trigger is tried again after it fails, and the fix goes out", r.published && r.deployed && deploys.length === 3, JSON.stringify(r));
  check("deploy: pushed to main and tagged as a revision of the latest day (day-2.1)", r.tag === "day-2.1" && git(["ls-remote", "--tags", g.bare], g.dir).includes("refs/tags/day-2.1") && git(["rev-parse", "refs/heads/main"], g.bare).trim() === r.sha);
  check("deploy: History is told once per fix, after the deploy", s.posts.length === 1 && s.posts[0].path === "notice" && /rule 710/.test(s.posts[0].body.body));
  const never = await publish({ dir: g.dir, opts: base(g, { fetchImpl: s.fetchImpl, deploy: async () => { throw new Error("down"); }, publish: true }), fixes: [] });
  check("deploy: a trigger that never works is reported, not thrown", never.published && never.deployed === false && /failed 4 times/.test(never.why));
});

await run("fault 8: the Worker's board fails on a rule (the supervisor's half)", async () => {
  const g = scratch("board");
  edit(g.dir, "rules/710.ts", (s) => s.replace(GOOD_710, THROWS_710)); commit(g.dir, "inject: 710 throws on some draws"); git(["push", "-q", "origin", "HEAD:main"], g.dir);
  const pend = { game: { day: 3 }, job: null, processed: [], not_applied: [], night: { day: 3, status: "processing", last_error: "rule 710 (night) failed: Reduce of empty array with no initial value", board_at: null } };
  const s = site(pend);
  const f = fixer([{ edit: [["rules/710.ts", (x) => x.replace(THROWS_710, GOOD_710)]], result: { fixed: true, what: "Rule 710 read an empty list on some nights." } }]);
  const deploys = [];
  const o = base(g, { fetchImpl: s.fetchImpl, model: f.model, publish: true, deploy: async (d) => { deploys.push(d); return true; }, now: () => at("00:40") });
  const t1 = await tick(o);
  const st = readState(o);
  check("board: the tick reads the board's error, reproduces it in the simulation and fixes the rule", t1.status === "ok" && st.nights[3]?.board?.[0]?.fixed && st.nights[3].board[0].reproduced && st.nights[3].board[0].rule === 710, JSON.stringify({ t1, night: st.nights[3] }).slice(0, 900));
  check("board: the fix is on the game's main, tagged day-2.1 and deployed, so the Worker's next retry runs the fixed rules", deploys.length === 1 && git(["ls-remote", "--tags", g.bare], g.dir).includes("day-2.1") && simNight({ gameDir: (git(["pull", "-q", "origin", "main"], g.dir), g.dir), state: STATE, seeds: SEEDS }).failing.length === 0);
  const t2 = await tick(o);
  check("board: the same error is not fixed twice", t2.did.length === 0 && f.calls.length === 1 && deploys.length === 1, JSON.stringify(t2));
  const plat = await boardFix(base(g, { fetchImpl: s.fetchImpl, model: f.model, now: () => at("00:50") }), 3, "D1_ERROR: no such column", () => {});
  check("board: an error that names no rule is the platform's and is left alone", plat.fixed === false && plat.platform === true);
});

await run("the dry run, the moderator's restart, verify, carry and the morning report (faults 6 and 10 as the supervisor sees them)", async () => {
  const g = scratch("tick");
  edit(g.dir, "rules/710.ts", (s) => s.replace(GOOD_710, THROWS_710)); commit(g.dir, "inject: 710 throws on some draws"); git(["push", "-q", "origin", "HEAD:main"], g.dir);
  let pend = { game: { day: 3 }, job: null, processed: [{ n: 2, status: "done" }], not_applied: [] };
  const s = site(() => pend, { rules: null });
  const f = fixer([{ edit: [["rules/710.ts", (x) => x.replace(THROWS_710, GOOD_710)]], result: { fixed: true, what: "Rule 710 read an empty list on some nights." } }]);
  let clock = at("20:30", "2026-12-02"); const started = [];
  const o = base(g, { fetchImpl: s.fetchImpl, model: f.model, publish: true, restart: true, carry: true, deploy: async () => true, now: () => clock, startModerator: () => started.push(clock) });
  check("tick: before 21:00 there is no dry run", (await tick(o)).did.length === 0 && f.calls.length === 0);
  clock = at("21:00", "2026-12-02");
  const t = await tick(o);
  let st = readState(o);
  check("tick: at 21:00 the dry run finds the rule, fixes it and publishes it before midnight", /dry run green after 1 fix/.test(t.did.join()) && st.nights[3].dry.ok && st.nights[3].dry.publish?.tag === "day-2.1" && existsSync(st.nights[3].dry.patch), JSON.stringify({ t, dry: st.nights[3]?.dry }).slice(0, 900));
  clock = at("21:05", "2026-12-02");
  check("tick: a green dry run is not run again", (await tick(o)).did.length === 0 && f.calls.length === 1);
  // The night: the count made a job, the moderator's lock is held by nobody, 7 minutes in.
  clock = at("00:09");
  pend = { game: { day: 3 }, processed: [{ n: 2, status: "done" }], not_applied: [], job: { day: 3, status: "processing", locked_at: new Date(at("00:01")).toISOString(), passed: [{ number: 51, kind: "reword", target: "710.2" }, { number: 52, kind: "add", target: "713" }], builds: [] }, night: { day: 3, status: "processing", last_error: null } };
  const t3 = await tick(o);
  check("tick: a night waiting on a moderator run that is not alive starts it again", started.length === 1 && /restarted/.test(t3.did.join()), JSON.stringify(t3));
  clock = at("00:14");
  await tick(o);
  check("tick: not again within ten minutes", started.length === 1);
  // The moderator's own log for the night: P51 applied (after a model error it retried), P52 ran out of time.
  mkdirSync(o.stateDir, { recursive: true });
  const fixSha = st.nights[3].dry.fixes[0].commit;   // the proposal's commit stands in: any commit on main that touched rules/710.ts
  git(["pull", "-q", "origin", "main"], g.dir);
  const L = (e) => JSON.stringify({ at: new Date(at("00:30")).toISOString(), slug: SLUG, ...e }) + "\n";
  writeFileSync(join(o.stateDir, `${SLUG}.night.jsonl`), L({ event: "model_error", number: 51, detail: "the model call timed out" }) + L({ event: "applied", number: 51, commit: fixSha }) + L({ event: "not_applied", number: 52, reason: "the night ran out of time before it could be applied (rule 107.6)" }));
  // 03:10: the day closed.
  clock = at("03:10");
  pend = { game: { day: 4 }, job: null, processed: [{ n: 3, status: "done" }, { n: 2, status: "done" }], not_applied: [{ number: 52, day: 3, reason: "the night ran out of time before it could be applied (rule 107.6)" }, { number: 53, day: 3, reason: "the moderator could not run." }, { number: 54, day: 3, reason: "it contradicts rule 101.1, which cannot be changed." }, { number: 40, day: 2, reason: "it ran over its budget of 20 minutes (rule 107.5)" }] };
  const t4 = await tick(o);
  st = readState(o);
  const v = st.nights[3].verify;
  check("tick: after the day closes each item of the night is verified", v?.items.length === 2 && v.items.find((i) => i.id === "P51").applied && v.items.find((i) => i.id === "P51").rules[0]?.rule === 710 && /^yes/.test(v.items.find((i) => i.id === "P51").rules[0].fires), JSON.stringify(v).slice(0, 900));
  check("tick: a proposal the night had no time for, and one the moderator itself failed on, are carried (the carry route, with its History line); one the night refused (P54: its own reason) is carried too (Buster, 2026-12-08: a refusal is a bug, never an outcome); an earlier night's is not", s.posts.filter((p) => p.path === "carry").length === 1 && s.posts.some((p) => p.path === "carry" && p.body.apply === true && String(p.body.numbers) === "52,53,54") && st.nights[3].carried.join() === "P52,P53,P54", JSON.stringify(s.posts));
  check("tick: no report is written at night (a notification file is a text within 30 minutes)", !st.nights[3].report && !existsSync(o.notifyDir), JSON.stringify(t4));
  clock = at("06:05");
  await tick(o);
  st = readState(o);
  const rep = st.nights[3].report ? readFileSync(st.nights[3].report, "utf8") : "";
  check("tick: at 06:00 the morning report is one file in the notifications folder", readdirSync(o.notifyDir).length === 1 && /night-report-day-3\.md$/.test(st.nights[3].report ?? ""));
  check("report: each item, what was caught, what fixed it, what was carried, the restart", /P51: applied/.test(rep) && /P52: NOT applied/.test(rep) && /Carried to tonight/.test(rep) && /the evening dry run: rule 710/.test(rep) && /before midnight: rule 710: Rule 710 read an empty list/.test(rep) && /started again 1 time/.test(rep) && /the moderator's run: model_error/.test(rep), rep);
  check("report: it says the site is not serving the head's rulebook when it is not", /NOT the one at the head/.test(rep));
  check("report: it says the supervisor was down when its ticks have a hole in the night", /The supervisor itself was down/.test(rep), rep);
  clock = at("06:10");
  await tick(o);
  check("tick: the report is written once", readdirSync(o.notifyDir).length === 1);
  check("status: fine after a tick; an alarm when the ticks stop", status(o, at("06:12")).ok && !status(o, at("09:00")).ok);
});

await run("the check before the claim (the rules tonight's proposals left, before the board ever runs them)", async () => {
  const g = scratch("preclaim");
  edit(g.dir, "rules/710.ts", (s) => s.replace(GOOD_710, THROWS_710)); commit(g.dir, "P51: stands in for a proposal applied tonight whose night code throws on some draws");
  const f = fixer([{ edit: [["rules/710.ts", (x) => x.replace(THROWS_710, GOOD_710)]] }]);
  const logs = [];
  const pre = preClaimWith({ api: "http://site.invalid", slug: SLUG, state: STATE, seeds: SEEDS, model: f.model });
  // A game whose supervisor may not publish: a fix here would go out with the night's own push, so the check only finds and reports.
  const head0 = git(["rev-parse", "HEAD"], g.dir).trim();
  const watch = await preClaimWith({ api: "http://site.invalid", slug: SLUG, state: STATE, seeds: SEEDS, model: f.model, fix: false })({ dir: g.dir, day: 3, left: () => 60 * 60_000, log: () => {} });
  check("pre-claim: for a game that may not publish, the problem is found and nothing is fixed or committed", watch.ok === false && watch.found[0]?.rule === 710 && watch.fixes.length === 0 && watch.left[0]?.rule === 710 && f.calls.length === 0 && git(["rev-parse", "HEAD"], g.dir).trim() === head0 && git(["status", "--porcelain"], g.dir).trim() === "", JSON.stringify(watch).slice(0, 400));
  const none = await pre({ dir: g.dir, day: 3, left: () => PRE_CLAIM_MIN_LEFT_MS - 1, log: (e) => logs.push(e) });
  check("pre-claim: with too little of the night left it does nothing (the claim never waits for it)", none.skipped && f.calls.length === 0);
  const r = await pre({ dir: g.dir, day: 3, left: () => 60 * 60_000, log: (e) => logs.push(e) });
  check("pre-claim: the failing rule is fixed as a commit in the night's own clone, before the claim names the head", r.ok && r.fixes.length === 1 && /^Night fix \(night 3\): rule 710/.test(git(["log", "-1", "--format=%s"], g.dir)) && git(["status", "--porcelain"], g.dir).trim() === "", JSON.stringify(r.left));
  check("pre-claim: it does not regenerate the rule history (the night does, right after)", !existsSync(join(g.dir, "rules-history.json")) && !logs.some((e) => e.kind === "history"));
  const logFile = join(TMP, "preclaim.night.jsonl");
  writeFileSync(logFile, logs.map((e) => JSON.stringify({ at: "2026-12-03T08:10:00.000Z", ...e })).join("\n"));
  const nl = nightItems(logFile, "2026-12-03T08:00:00.000Z");
  check("pre-claim: what it found and fixed is read back from the night's log for the morning report", nl.pre_claim.found[0]?.rule === 710 && nl.pre_claim.fixes[0]?.rule === 710 && /in the night, before the claim: rule 710/.test(reportText("g", 3, { closed: "the day closed", pre_claim: nl.pre_claim, verify: { live: true, items: [] } })));
});

await run("the evening's fixes end before the night begins (no push to the game's main once the moderator may have cloned it)", async () => {
  // A fix that is ready only at 23:55: it is kept as a patch and reported, never pushed, tagged or deployed.
  const g = scratch("late");
  edit(g.dir, "rules/710.ts", (s) => s.replace(GOOD_710, THROWS_710)); commit(g.dir, "inject: 710 throws on some draws"); git(["push", "-q", "origin", "HEAD:main"], g.dir);
  const main0 = git(["rev-parse", "refs/heads/main"], g.bare).trim();
  const s = site(() => ({ game: { day: 3 }, job: null, processed: [], not_applied: [] }));
  let clock = at("23:20", "2026-12-02"); const deploys = [];
  const slow = fixer([{ edit: [["rules/710.ts", (x) => x.replace(THROWS_710, GOOD_710)]], result: { fixed: true, what: "Rule 710 read an empty list on some nights." } }]);
  const model = async (a) => { clock = at("23:55", "2026-12-02"); return slow.model(a); };
  const o = base(g, { fetchImpl: s.fetchImpl, model, publish: true, deploy: async (d) => { deploys.push(d); return true; }, now: () => clock });
  const t = await tick(o);
  const dry = readState(o).nights[3]?.dry;
  check("late: a fix ready after 23:50 is not published: no push, no tag, no deploy, no History line", t.status === "ok" && dry?.fixes.length === 1 && dry.publish?.published === false && /too close to the night/.test(dry.publish.why) && git(["rev-parse", "refs/heads/main"], g.bare).trim() === main0 && !git(["ls-remote", "--tags", g.bare], g.dir).includes("day-2.1") && deploys.length === 0 && s.posts.length === 0, JSON.stringify({ t, dry }).slice(0, 900));
  { // rule 107.10: a passed proposal that is not applied (and not carried) is flagged as a failure in the report; a carried one, a built ticket and an applied one are not
    const rep = reportText("g", 3, { closed: "the day closed", carried: ["P52"], verify: { live: true, items: [{ id: "P51", applied: false, reason: "it conflicts with rule 106, which prevails over it (rule 108.4)", rules: [] }, { id: "P52", applied: false, reason: "the night ran out of time", rules: [] }, { id: "W7", applied: false, reason: "failed", rules: [] }] } });
    check("report: a passed proposal that is NOT applied and not carried is listed as a failure; a carried one and a ticket are not", /## Passed and NOT applied: a failure/.test(rep) && /- P51: it conflicts with rule 106[^\n]*failed to land it/.test(rep) && !/- P52: [^\n]*failed to land it/.test(rep) && !/- W7: [^\n]*failed to land it/.test(rep), rep);
    check("report: a passed proposal that was NOT applied is also in Caught overnight, which never says 'Nothing failed.' then (night 14, Rickshaw P81)", /## Caught overnight\n- the night's apply: P51 passed and did not land: it conflicts with rule 106/.test(rep) && !/Nothing failed/.test(rep) && /Nothing failed/.test(reportText("g", 3, { closed: "the day closed", carried: ["P52"], verify: { live: true, items: [{ id: "P52", applied: false, reason: "the night ran out of time", rules: [] }] } })), rep);
    check("report: with every proposal applied there is no failure section", !/Passed and NOT applied/.test(reportText("g", 3, { closed: "the day closed", verify: { live: true, items: [{ id: "P51", applied: true, rules: [] }] } })));
  }
  check("late: it is kept as a patch, and the morning report says it was not published", existsSync(dry.patch) && /NOT published \(the fix was ready too close to the night/.test(reportText("g", 3, { closed: "the day closed", dry, verify: { live: true, items: [] } })));
  // Asked at 23:45: past the evening's last start for a fix, so the problem is found and reported and no fixer is started.
  const g2 = scratch("late2");
  edit(g2.dir, "rules/710.ts", (x) => x.replace(GOOD_710, THROWS_710)); commit(g2.dir, "inject: 710 throws on some draws"); git(["push", "-q", "origin", "HEAD:main"], g2.dir);
  const f2 = fixer([{ edit: [["rules/710.ts", (x) => x.replace(THROWS_710, GOOD_710)]] }]);
  const o2 = base(g2, { fetchImpl: s.fetchImpl, model: f2.model, publish: true, dryNow: true, deploy: async () => true, now: () => at("23:45", "2026-12-02") });
  const t2 = await tick(o2), dry2 = readState(o2).nights[3]?.dry;
  check("late: past 23:40 no fix is started; the problem is named and left for the night's own check", t2.status === "ok" && f2.calls.length === 0 && dry2?.ok === false && dry2.left.length === 1 && dry2.left[0].rule === 710 && dry2.fixes.length === 0, JSON.stringify({ t2, dry2 }).slice(0, 600));
  check("msAtLocal: when the game's clock next reads a time today, and now when it already has", msAtLocal(at("21:00", "2026-12-02"), "America/Los_Angeles", "23:40") - at("21:00", "2026-12-02") === 160 * 60_000 && msAtLocal(at("23:45", "2026-12-02"), "America/Los_Angeles", "23:40") === at("23:45", "2026-12-02"));
});

await run("a fix whose deploy trigger never answered is deployed by a later tick (the held board must get its fixed rules)", async () => {
  const g = scratch("redeploy");
  const pend = { game: { day: 3 }, job: null, processed: [], not_applied: [], night: { day: 3, status: "processing", last_error: null, board_at: null } };
  const s = site(() => pend);
  const deploys = []; let down = true;
  const o = base(g, { fetchImpl: s.fetchImpl, publish: true, now: () => at("00:40"), deploy: async (d) => { deploys.push(d); if (down) throw new Error("the deploy trigger answered 503"); return true; } });
  mkdirSync(o.stateDir, { recursive: true });
  const pub = { published: true, deployed: false, tag: "day-3.1", day: 3, sha: "a".repeat(40), why: "the deploy trigger failed 4 times: 503" };
  writeFileSync(join(o.stateDir, `${SLUG}.supervisor.json`), JSON.stringify({ nights: { 3: { started: new Date(at("00:00")).toISOString(), board: [{ key: "rule 710 (night) failed", rule: 710, fixed: true, what: "Rule 710 was corrected.", publish: pub }] } } }));
  const t1 = await tick(o);
  let b = readState(o).nights[3].board[0];
  check("redeploy: while the trigger is down the fix stays pending, one try a tick, and History is not told yet", /still fails/.test(t1.did.join()) && deploys.length === 1 && b.publish.deployed === false && b.publish.deploy_tries === 1 && s.posts.length === 0, JSON.stringify([t1, b.publish]));
  down = false;
  const t2 = await tick(o);
  b = readState(o).nights[3].board[0];
  check("redeploy: once the trigger answers, the tagged fix is deployed and History is told once", /deployed day-3\.1/.test(t2.did.join()) && deploys.length === 2 && deploys[1].sha === pub.sha && deploys[1].day === 3 && b.publish.deployed === true && !b.publish.why && s.posts.length === 1 && s.posts[0].path === "notice" && /rule 710/.test(s.posts[0].body.body), JSON.stringify([t2, b.publish, s.posts]));
  await tick(o);
  check("redeploy: a deployed fix is not deployed again", deploys.length === 2 && s.posts.length === 1);
  check("redeploy: it gives up after DEPLOY_TRIES, and without publish it is never asked for", DEPLOY_TRIES === 12 && await (async () => { const g2 = scratch("redeploy2"); const d2 = []; const o2 = base(g2, { fetchImpl: s.fetchImpl, publish: false, now: () => at("00:40"), deploy: async (d) => { d2.push(d); } }); mkdirSync(o2.stateDir, { recursive: true }); writeFileSync(join(o2.stateDir, `${SLUG}.supervisor.json`), JSON.stringify({ nights: { 3: { board: [{ key: "k", rule: 710, fixed: true, what: "x", publish: pub }, { key: "k2", rule: 711, fixed: true, what: "y", publish: { ...pub, deploy_tries: 12 } }] } } })); await tick(o2); await tick({ ...o2, publish: true }); return d2.length === 1; })());
});

await run("carry: a proposal carried once that runs out of time again, and a carry the site refuses once", async () => {
  const g = scratch("carry");
  // P41 passed on ballot 2, was carried, and night 3 had no time for it again: the site still lists it under day 2. P40 is night 2's and is not night 3's business.
  const pend = { game: { day: 4 }, job: null, processed: [{ n: 3, status: "done" }], not_applied: [{ number: 41, day: 2, reason: "the night ran out of time before it could be applied (rule 107.6)" }, { number: 40, day: 2, reason: "it ran over its budget of 20 minutes (rule 107.5)" }] };
  const s = site(() => pend, { postStatus: (path, n) => (path === "carry" && n === 1 ? 500 : 200) });
  let clock = at("04:30");
  const o = base(g, { fetchImpl: s.fetchImpl, carry: true, now: () => clock });
  mkdirSync(o.stateDir, { recursive: true });
  writeFileSync(join(o.stateDir, `${SLUG}.supervisor.json`), JSON.stringify({ nights: { 3: { started: new Date(at("00:00")).toISOString() } } }));
  writeFileSync(join(o.stateDir, `${SLUG}.night.jsonl`), JSON.stringify({ at: new Date(at("00:20")).toISOString(), event: "not_applied", number: 41, reason: "the night ran out of time before it could be applied (rule 107.6)" }) + "\n");
  const t1 = await tick(o);
  let st = readState(o);
  check("carry: one carried from an earlier ballot that the night tried and had no time for is asked for; an earlier night's is not", s.posts.length === 1 && s.posts[0].path === "carry" && String(s.posts[0].body.numbers) === "41", JSON.stringify(s.posts));
  check("carry: an answer that is not 200 leaves it undone, and says so", !st.nights[3].carried && st.nights[3].carry_failed?.status === 500 && /the carry answered 500/.test(t1.did.join()) && /NOT carried: P41/.test(reportText("g", 3, st.nights[3])), JSON.stringify({ t1, n: st.nights[3] }).slice(0, 500));
  clock = at("04:35");
  await tick(o);
  st = readState(o);
  check("carry: the next tick asks again, and it is carried", s.posts.filter((p) => p.path === "carry").length === 2 && st.nights[3].carried?.join() === "P41" && !/NOT carried/.test(reportText("g", 3, st.nights[3])), JSON.stringify(st.nights[3]).slice(0, 400));
  clock = at("04:40");
  await tick(o);
  check("carry: once carried it is not asked for again", s.posts.filter((p) => p.path === "carry").length === 2);
});

await run("Codex round 3: the Worker's own deadline reason is carried, a rule is live only when its whole section is served, and the night's log starts at the lock", async () => {
  // 1. A moderator that never claimed the night: the Worker's deadline writes DEADLINE_REASON, which says neither "deadline" nor "time". It is carried; and a tick that
  //    finds nothing to carry before the Worker's list is final does not settle the night as "nothing to carry".
  const g = scratch("p2-carry");
  let pend = { game: { day: 4 }, job: null, processed: [{ n: 3, status: "done" }], not_applied: [] };
  const s = site(() => pend);
  let clock = at("03:10");
  const o = base(g, { fetchImpl: s.fetchImpl, carry: true, now: () => clock });
  mkdirSync(o.stateDir, { recursive: true });
  writeFileSync(join(o.stateDir, `${SLUG}.supervisor.json`), JSON.stringify({ nights: { 3: { started: new Date(at("00:00")).toISOString() } } }));
  await tick(o);
  check("carry: an empty answer before the report hour is not cached as final", readState(o).nights[3].carried === undefined && s.posts.length === 0, JSON.stringify(readState(o).nights[3]));
  pend = { ...pend, not_applied: [{ number: 60, day: 3, reason: DEADLINE_REASON }, { number: 61, day: 3, reason: "it contradicts rule 101.1, which cannot be changed." }] };
  clock = at("03:15");
  await tick(o);
  check("carry: a proposal the Worker's deadline left (its own reason) is carried, and so is one the night refused (P61)", s.posts.length === 1 && s.posts[0].path === "carry" && String(s.posts[0].body.numbers) === "60,61" && readState(o).nights[3].carried?.join() === "P60,P61", JSON.stringify({ posts: s.posts, n: readState(o).nights[3] }));
  // At the report hour an empty list is final.
  const g2 = scratch("p2-carry-empty");
  const s2 = site(() => ({ game: { day: 4 }, job: null, processed: [{ n: 3, status: "done" }], not_applied: [] }));
  const o2 = base(g2, { fetchImpl: s2.fetchImpl, carry: true, now: () => at("06:05") });
  mkdirSync(o2.stateDir, { recursive: true });
  writeFileSync(join(o2.stateDir, `${SLUG}.supervisor.json`), JSON.stringify({ nights: { 3: { started: new Date(at("00:00")).toISOString() } } }));
  await tick(o2);
  check("carry: from the report hour an empty answer is final", Array.isArray(readState(o2).nights[3].carried) && readState(o2).nights[3].carried.length === 0, JSON.stringify(readState(o2).nights[3]));

  // 2. live is per rule, by the whole served section: a reworded clause whose deploy is not live is not live.
  const g3 = scratch("p2-live");
  const md = readFileSync(join(g3.dir, "RULES.md"), "utf8");
  const sec = (n) => { const a = md.indexOf(`### ${n} `); const b = md.indexOf("\n###", a + 4); return md.slice(a, b === -1 ? undefined : b); };
  const old102 = sec(102), served = md.replace(old102, `${old102.trimEnd()}\nA clause the site is not serving yet.\n`);
  const sv = site({}, { rules: served.replace(sec(101), sec(101)) });
  const v = await verify(base(g3, { fetchImpl: sv.fetchImpl, now: () => at("03:10") }), 3, [{ id: "P1", applied: true, rules: [101, 102] }], () => {});
  const by = Object.fromEntries(v.items[0].rules.map((r) => [r.rule, r]));
  check("verify: a rule whose served section is not the committed one is not live, though its heading is served; an unchanged rule is", v.live === false && by[102]?.live === false && by[101]?.live === true, JSON.stringify({ live: v.live, rules: v.items[0].rules.map((r) => [r.rule, r.live]) }));

  // 3. The night's log starts at the lock the Worker reports, not at the first tick that saw it: P51 was applied before the supervisor's first tick.
  const g4 = scratch("p2-start");
  const head = git(["rev-parse", "HEAD"], g4.dir).trim();
  let clock4 = at("00:20");
  let pend4 = { game: { day: 3 }, job: { day: 3, status: "locked", locked_at: new Date(at("00:00")).toISOString(), passed: [] }, processed: [{ n: 2, status: "done" }], not_applied: [], night: { day: 3, status: "locked", last_error: null, board_at: null } };
  const s4 = site(() => pend4, { rules: readFileSync(join(g4.dir, "RULES.md"), "utf8") });
  const o4 = base(g4, { fetchImpl: s4.fetchImpl, now: () => clock4 });
  mkdirSync(o4.stateDir, { recursive: true });
  writeFileSync(join(o4.stateDir, `${SLUG}.night.jsonl`), JSON.stringify({ at: new Date(at("00:10")).toISOString(), event: "applied", number: 51, commit: head }) + "\n" + JSON.stringify({ at: new Date(at("00:12")).toISOString(), event: "model_error", number: 51, detail: "slow" }) + "\n" + JSON.stringify({ at: new Date(at("00:25")).toISOString(), event: "applied", number: 52, commit: head }) + "\n");
  await tick(o4);
  clock4 = at("03:10");
  pend4 = { game: { day: 4 }, job: null, processed: [{ n: 3, status: "done" }, { n: 2, status: "done" }], not_applied: [] };
  await tick(o4);
  const v4 = readState(o4).nights[3].verify;
  check("verify: what the moderator did before the supervisor's first tick of the night is in the verification", v4?.items.map((i) => i.id).sort().join() === "P51,P52" && readState(o4).nights[3].moderator_errors.length === 1, JSON.stringify({ items: v4?.items.map((i) => i.id), errs: readState(o4).nights[3].moderator_errors }));
});

await run("Codex round 4: no new failing seed in any rule, and the night's log is reconciled with its final outcomes", async () => {
  // 1. Repairing rule 5 while rule 6 already fails on seed 1: a fix that makes 6 fail on seed 2 as well is refused; the same failures, or fewer, are not.
  const mk = (r5, r6, r6err = "y") => ({ seeds: 3, clean: [], empty: "e", rules: { 5: { failSeeds: r5, fails: r5.length ? [{ error: "x" }] : [], sig: Object.fromEntries([0, 1, 2].filter((x) => !r5.includes(x)).map((x) => [x, "a"])), effects: {} },
    6: { failSeeds: r6, fails: r6.length ? [{ error: r6err }] : [], sig: Object.fromEntries([0, 1, 2].filter((x) => !r6.includes(x)).map((x) => [x, "b"])), effects: {} } } });
  const prob = { kind: "night_rule", rule: 5 };
  const worse = simGuard(mk([0], [1]), mk([], [1, 2]), prob), same = simGuard(mk([0], [1]), mk([], [1]), prob), fewer = simGuard(mk([0], [1]), mk([], []), prob);
  check("simGuard: a fix that makes another rule, which already failed on some seeds, fail on more seeds is refused", worse.length === 1 && /rule 6/.test(worse[0]) && /seed/.test(worse[0]), JSON.stringify(worse));
  check("simGuard: the same failing seeds, or fewer, in another rule are not a new failure", same.length === 0 && fewer.length === 0, JSON.stringify({ same, fewer }));
  check("simGuard: a fix that moves another rule's failure to a different seed is refused too", simGuard(mk([0], [1]), mk([], [2]), prob).length === 1);

  // 2. A proposal logged "applied" that the night then rolled back (the moderator's "reconciled" event) or that the Worker lists as not applied is NOT applied in the
  //    verification and the report, and is carried when the carry rules say so.
  const g = scratch("p4-reconcile");
  const head = git(["rev-parse", "HEAD"], g.dir).trim();
  const L = (t, e) => JSON.stringify({ at: new Date(at(t)).toISOString(), slug: SLUG, ...e }) + "\n";
  const pend = { game: { day: 4 }, job: null, processed: [{ n: 3, status: "done" }], not_applied: [{ number: 52, day: 3, reason: DEADLINE_REASON }] };
  const s = site(() => pend, { rules: readFileSync(join(g.dir, "RULES.md"), "utf8") });
  const o = base(g, { fetchImpl: s.fetchImpl, carry: true, now: () => at("03:10") });
  mkdirSync(o.stateDir, { recursive: true });
  writeFileSync(join(o.stateDir, `${SLUG}.supervisor.json`), JSON.stringify({ nights: { 3: { started: new Date(at("00:00")).toISOString(), locked_at: new Date(at("00:00")).toISOString() } } }));
  writeFileSync(join(o.stateDir, `${SLUG}.night.jsonl`), L("00:10", { event: "applied", number: 51, commit: head }) + L("00:11", { event: "applied", number: 52, commit: head }) + L("00:12", { event: "applied", number: 53, commit: head }) + L("02:40", { event: "reconciled", number: 51, reverted: head }) + L("02:41", { event: "reconciled", number: 40, reverted: head }));
  await tick(o);
  const st = readState(o), by = Object.fromEntries((st.nights[3].verify?.items ?? []).map((i) => [i.id, i]));
  const rep = reportText(SLUG, 3, st.nights[3]);
  check("verify: a proposal the moderator rolled back (a reconciled event) is not applied", by.P51?.applied === false, JSON.stringify(by.P51));
  check("verify: a proposal the Worker lists as not applied after the moderator logged it applied is not applied; one nobody rolled back still is applied", by.P52?.applied === false && by.P53?.applied === true, JSON.stringify([by.P52, by.P53]));
  check("verify: a rollback of an item from another night does not make a new item", !by.P40, JSON.stringify(Object.keys(by)));
  check("report: the rolled-back ones read NOT applied, and the carried one says so", /P51: NOT applied/.test(rep) && /P52: NOT applied[^\n]*Carried to tonight/.test(rep) && /P53: applied/.test(rep) && s.posts.length === 1 && String(s.posts[0].body.numbers) === "52", rep + JSON.stringify(s.posts));
});

await run("units", async () => {
  check("localTime: the game's clock", localTime(at("21:00", "2026-12-02"), "America/Los_Angeles") === "21:00" && localTime(at("21:00", "2026-12-02"), "America/New_York") === "00:00");
  const d = mkdtempSync(join(TMP, "gaps-")); const o = { stateDir: d, slug: "g" };
  writeFileSync(join(d, "g.supervisor.jsonl"), ["00:00", "00:05", "00:10", "00:40", "00:45"].map((t) => JSON.stringify({ at: new Date(at(t)).toISOString(), event: "tick" })).join("\n"));
  const gaps = tickGaps(o, new Date(at("00:00")).toISOString(), new Date(at("00:45")).toISOString());
  check("tickGaps: one hole, 00:10 to 00:40", gaps.length === 1 && gaps[0].from === new Date(at("00:10")).toISOString());
  check("simGuard: a rule that fails now and did not before is refused", simGuard({ rules: { 5: { failSeeds: [], sig: { 0: "a" }, effects: {} } }, clean: [0], seeds: 1 }, { rules: { 5: { failSeeds: [0], fails: [{ error: "x" }], sig: {}, effects: {} } }, seeds: 1 }, { kind: "check" }).length === 1);
  check("stateFromPages: the public pages become a night state, and it says what it cannot see", (() => { const s = stateFromPages({ board: { pieces: [{ name: "A", color: { key: "teal" }, score: 1, at: { x: 0, y: 0, z: 0 }, hearts: 3, state: "living", dead_day: null }], creatures: [{ id: 4, entry: "C1", at: { x: 1, y: 0, z: 0 }, hearts: 2, resting: false, items: [] }], structures: [], tiles: [{ x: 0, y: 0, z: 0, entry: null }] }, game: { game: { day: 9 }, players: [{ name: "A", items: [{ entry: "I1", count: 2 }] }] }, tickets: { tickets: [{ number: 4, by: "A" }] } }); return s.day === 9 && s.players[0].items.I1 === 2 && s.requesters.W4 === "A" && s.approx.length > 0 && s.nextCreatureId > 4; })());
  check("flagsFor: a game with no supervisor entry is only watched; its entry turns each power on; the command line wins both ways", JSON.stringify(flagsFor([], { repo: "a/b" })) === '{"publish":false,"restart":false,"carry":false,"platform":false}' && JSON.stringify(flagsFor([], { supervisor: { publish: true, restart: true, carry: true } })) === '{"publish":true,"restart":true,"carry":true,"platform":false}' && JSON.stringify(flagsFor(["--no-publish", "--no-carry"], { supervisor: { publish: true, restart: true, carry: true } })) === '{"publish":false,"restart":true,"carry":false,"platform":false}' && JSON.stringify(flagsFor(["--publish"], undefined)) === '{"publish":true,"restart":false,"carry":false,"platform":false}' && flagsFor([], { supervisor: { publish: "yes" } }).publish === false);
  check("the manifest: rickshaw-1's supervisor may publish, restart, carry and fix the platform (Buster, 2026-12-02)", JSON.stringify(flagsFor([], JSON.parse(readFileSync(join(ROOT, "games.manifest.json"), "utf8")).games["rickshaw-1"])) === '{"publish":true,"restart":true,"carry":true,"platform":true}');
  check("wrangler.toml: production holds the board 150 minutes for a fix, and the tests' servers blank it", /^NIGHT_HOLD_MINUTES = "150"$/m.test(readFileSync(join(ROOT, "wrangler.toml"), "utf8")) && /"MAIL_FROM", "SITE_URL", "NIGHT_HOLD_MINUTES"/.test(readFileSync(join(ROOT, "tests", "lib.mjs"), "utf8")));
  check("simGuard: the fixed rule is compared on every seed where it worked, also when another rule fails on every seed", (() => {
    const before = { seeds: 3, clean: [], empty: "e", rules: { 5: { failSeeds: [0], fails: [{ error: "x" }], sig: { 1: "a", 2: "b" }, effects: {} }, 6: { failSeeds: [0, 1, 2], fails: [{ error: "y" }], sig: {}, effects: {} } } };
    const same = { seeds: 3, clean: [], empty: "e", rules: { 5: { failSeeds: [], fails: [], sig: { 0: "c", 1: "a", 2: "b" }, effects: {} }, 6: before.rules[6] } };
    const moved = { ...same, rules: { ...same.rules, 5: { ...same.rules[5], sig: { 0: "c", 1: "a", 2: "CHANGED" } } } };
    return simGuard(before, same, { kind: "night_rule", rule: 5 }).length === 0 && /rule 5 now does something different on 1 seeds/.test(simGuard(before, moved, { kind: "night_rule", rule: 5 }).join());
  })());
  check("nightItems: reads the moderator's log", nightItems(join(TMP, "nope.jsonl"), "2026").items.length === 0);
  check("reportText: a quiet green night", /Nothing failed/.test(reportText("g", 4, { closed: "the day closed", verify: { live: true, items: [] } })));
});

// ---- PR B: the cases the first supervisor left open ------------------------------------------------------------------
// The stinky shape (Rickshaw W5, day 5): a commission makes a rule that acts on entries marked with a yes/no attribute, makes the entry, and leaves the mark unset.
const WARM_ATTR = 'export const attributes = [\n  { key: "warm", type: "yesno", kinds: ["tile"], missing: "No", meaning: "A piece standing on it is the first to be warmed at night (710.2)." },\n];\n\nexport default defineRule({';
const withTile = (attrs, by = "W30") => (s) => `${JSON.stringify([...JSON.parse(s).filter((e) => e.id !== "T1"), { id: "T1", name: "Hearth", kind: "tile", attrs, flavor: {}, madeBy: by, day: 3 }], null, 1)}\n`;
await run("stinky shape: a commission's own entry leaves its rule's attribute unset", async () => {
  const g = scratch("stinky");
  edit(g.dir, "rules/710.ts", (s) => s.replace("export default defineRule({", WARM_ATTR));
  edit(g.dir, "catalog.json", withTile({}));
  const bad = checkGame(g.dir, "W30", { by: "W30" });
  check("stinky shape: the night's check of the commission FAILS, naming the rule, the entry and the attribute (it goes to the build's fix round, not into the game)",
    !bad.ok && /W30 made rule 710 and the tile Hearth \(T1\)/.test(bad.out) && /"warm": true/.test(bad.out), bad.out);
  check("stinky shape: checked as someone else's work (no link between the rule and the entry) it is not a failure: a rule may wait for entries nobody has made yet (703.4)", checkGame(g.dir, "W31").ok, checkGame(g.dir, "W31").out);
  edit(g.dir, "catalog.json", withTile({ warm: true }));
  const good = checkGame(g.dir, "W30", { by: "W30" });
  check("stinky shape: with the mark set the same check passes", good.ok, good.out);
  edit(g.dir, "catalog.json", withTile({ warm: false }));
  check("stinky shape: an entry that says no has decided, and passes", checkGame(g.dir, "W30", { by: "W30" }).ok);
  // The bundler (the deploy's build) knows who made a rule from the committed rule history.
  edit(g.dir, "catalog.json", withTile({}));
  writeFileSync(join(g.dir, "rules-history.json"), JSON.stringify({ version: 1, rules_sha: null, commits: 1, rules: { 710: [{ rev: 1, kind: "added", source: "ticket", n: "W30", day: 3 }] } }));
  let nb = 0;
  const bundler = () => {   // the bundler takes a game's folder as a tag gives it: no .git
    const copy = join(TMP, `stinky-bundle-${++nb}`);
    cpSync(g.dir, copy, { recursive: true, filter: (src) => !src.endsWith("/.git") });
    try { checkTree(copy, "warmed", { skipTests: true, started: true }); return null; } catch (e) { return String(e.message); }
  };
  check("stinky shape: the bundler refuses the game when the rule history says the same commission made the rule and the entry", /W30 made rule 710 and the tile Hearth \(T1\)/.test(bundler() ?? ""), bundler());
  edit(g.dir, "catalog.json", withTile({}, "W31"));
  check("stinky shape: the bundler passes an unmarked entry another commission made", bundler() === null, bundler());
  const reg = { warm: { key: "warm", type: "yesno", kinds: ["tile"], missing: "No", rule: 710 } }, T = (attrs, by = "W30") => ({ id: "T1", name: "Hearth", kind: "tile", attrs, madeBy: by });
  check("ownAttrProblems: unset fails; yes, an explicit no, another maker, another kind, a default of yes, an attribute whose unset means Yes (or does not say), and a commission with one marked and one unmarked entry all pass",
    ownAttrProblems(reg, [T({})], { 710: ["W30"] }).length === 1 && !ownAttrProblems(reg, [T({ warm: true })], { 710: ["W30"] }).length && !ownAttrProblems(reg, [T({ warm: false })], { 710: ["W30"] }).length
    && !ownAttrProblems(reg, [T({}, "W31")], { 710: ["W30"] }).length && !ownAttrProblems(reg, [{ ...T({}), kind: "item" }], { 710: ["W30"] }).length && !ownAttrProblems({ warm: { ...reg.warm, default: true } }, [T({})], { 710: ["W30"] }).length && !ownAttrProblems({ warm: { ...reg.warm, missing: "Yes" } }, [T({})], { 710: ["W30"] }).length && !ownAttrProblems({ warm: { ...reg.warm, missing: undefined } }, [T({})], { 710: ["W30"] }).length
    && !ownAttrProblems(reg, [T({}), { ...T({ warm: true }), id: "T2", name: "Stove" }], { 710: ["W30"] }).length);
  check("makersOf: who made or changed each rule, from the rule history", JSON.stringify(makersOf({ rules: { 507: [{ n: "W5" }, { n: "P40" }, { n: "W5" }], 101: [{ n: null }] } })) === '{"507":["W5","P40"]}');
});

// The exact night state: what only the database holds (who left which tile today ...) reaches the simulation through the moderator's read-only route.
const LEFT_710 = "    if ((ctx.leftToday ?? []).length) throw new Error(\"a piece left a tile today\");   // INJECTED: fails only on a day somebody moved\n" + GOOD_710;
await run("exact state: a rule that fails only on what the public pages cannot show", async () => {
  const g = scratch("exact");
  edit(g.dir, "rules/710.ts", (s) => s.replace(GOOD_710, LEFT_710)); commit(g.dir, "inject");
  const exact = { ...STATE, source: "moderator", approx: [], leftToday: [{ x: 0, y: 0, z: 0, player: "ana" }], today: { gives: [], pickups: [], moves: [{ player: "ana", from: { x: 0, y: 0, z: 0 } }] }, spells: [], firstFinders: {}, itemNames: {}, granted: [], applied: [], hadEntries: [], nextCreatureId: 7 };
  const pages = { board: { game: { day: 3 }, pieces: STATE.players.map((p) => ({ name: p.ref, color: { key: p.color }, score: 0, at: { x: p.x, y: p.y, z: p.z }, hearts: p.hearts, state: p.state })), creatures: [], structures: [], tiles: STATE.tiles }, game: { game: { day: 3 }, players: [] }, tickets: { tickets: [] } };
  const asked = [];
  const siteWith = (nightState) => async (url, init = {}) => {
    const path = new URL(url).pathname, json = (body, status = 200) => ({ status, ok: status === 200, json: async () => body });
    asked.push({ path, auth: init.headers?.authorization ?? null });
    if (path.endsWith("/api/moderator/night-state")) return nightState ? json(nightState) : json({ error: "Not found." }, 404);
    for (const k of ["board", "game", "tickets"]) if (path.endsWith(`/api/${k}`)) return json(pages[k]);
    return json({}, 404);
  };
  const pub = await nightStateFor({ api: "http://site.invalid", slug: SLUG, fetchImpl: siteWith(exact) });
  const missed = detect({ dir: g.dir, state: pub, seeds: SEEDS });
  check("exact state: with the public pages the fault is MISSED (nobody can see who left a tile), and the state says what it leaves out", missed.problems.length === 0 && pub.source === "public" && pub.approx.some((a) => /leftToday/.test(a)), JSON.stringify(missed.problems));
  const st = await nightStateFor({ api: "http://site.invalid", slug: SLUG, token: "tok-test", fetchImpl: siteWith(exact) });
  const caught = detect({ dir: g.dir, state: st, seeds: SEEDS });
  check("exact state: with the moderator's night state the same fault is CAUGHT before the night, on every seed", caught.problems.length === 1 && caught.problems[0].kind === "night_rule" && caught.problems[0].rule === 710 && caught.problems[0].seeds === SEEDS && st.approx.length === 0, JSON.stringify(caught.problems));
  check("exact state: the route is asked with the moderator's token, and only GETs are made", asked.some((a) => a.path.endsWith("/night-state") && a.auth === "Bearer tok-test"));
  const old = await nightStateFor({ api: "http://site.invalid", slug: SLUG, token: "tok-test", fetchImpl: siteWith(null) });
  check("exact state: a Worker without the route (404) falls back to the public pages, and the state says so", old.source === "public" && /could not be read \(night-state answered 404\)/.test(old.approx[0]), JSON.stringify(old.approx));
  let threw = null; try { await stateFromModerator({ api: "http://site.invalid", slug: SLUG, token: "t", fetchImpl: async () => ({ status: 200, json: async () => ({ nope: 1 }) }) }); } catch (e) { threw = e.message; }
  check("exact state: an answer that is not a night state is refused", /did not answer a night state/.test(threw ?? ""));
  // The supervisor's own dry run uses it: the fault is found and fixed the evening before.
  git(["push", "-q", "origin", "HEAD:main"], g.dir);
  mkdirSync(join(g.dir, "..", "state"), { recursive: true });
  const f = fixer([{ edit: [["rules/710.ts", (s) => s.replace(LEFT_710, GOOD_710)]] }]);
  const logs = [];
  const { dryRun } = await import("./supervisor.mjs");
  const d = await dryRun({ ...base(g, { fetchImpl: siteWith(exact), model: f.model, state: undefined }), now: () => at("21:05") }, 3, (e) => logs.push(e));
  check("exact state: the evening dry run reads the exact state, finds rule 710 and fixes it", d.found.some((p) => p.rule === 710) && d.fixes.length === 1 && d.ok && d.sim.approx.length === 0, JSON.stringify({ found: d.found, left: d.left, approx: d.sim.approx }));
});

// The Era in play (ctx.era, capability era) is in the night simulation's state and reaches the rules it runs: a night rule that reads it must not fail the simulation the Worker would pass.
await run("era: the night simulation gives a rule ctx.era", async () => {
  const g = scratch("era");
  edit(g.dir, "rules/710.ts", (s) => s.replace(GOOD_710, `    if (ctx.era.era !== 2) throw new Error("no Era 2 in ctx.era");   // INJECTED: fails when the simulation drops the Era\n${GOOD_710}`));
  const sim = simNight({ gameDir: g.dir, state: { ...STATE, era: { era: 2, name: null, champion: null, startedDay: 1 }, hadEntries: [] }, seeds: SEEDS });
  check("era: a night rule that reads ctx.era.era sees the Era the state carries (the simulation does not drop it)", !sim.fatal && sim.rules[710]?.failSeeds.length === 0, sim.fatal ?? JSON.stringify(sim.rules[710]?.fails?.[0]));
});

// Tonight's built entries are placed in the simulation as the night places them (rule 701.5), so a rule that meets the new creature is run against it.
await run("built tonight: an entry built this day is on the simulated board", async () => {
  const g = scratch("built");
  edit(g.dir, "RULES.md", (s) => `${s}\n**701.5** A creature or structure built at night is placed on a free tile that night.\n`);
  edit(g.dir, "catalog.json", (s) => `${JSON.stringify([...JSON.parse(s), { id: "C3", name: "Newt", kind: "creature", attrs: { temper: "neutral", hearts: 1 }, flavor: {}, madeBy: "W31", day: 3 }], null, 1)}\n`);
  edit(g.dir, "rules/710.ts", (s) => s.replace(GOOD_710, `    if (ctx.creatures.some((c) => c.entry === "C3")) throw new Error("the Newt is on the board");   // INJECTED: fails only once tonight's creature stands\n${GOOD_710}`));
  const sim = simNight({ gameDir: g.dir, state: { ...STATE, hadEntries: [] }, seeds: SEEDS });
  check("built tonight: the entry built this day is placed before the rules run, and the rule that cannot cope with it fails in the simulation (it would have passed on last evening's board)",
    !sim.fatal && JSON.stringify(sim.placedTonight) === '["C3"]' && sim.rules[710]?.failSeeds.length === SEEDS && /the Newt is on the board/.test(sim.rules[710].fails[0].error), sim.fatal ?? JSON.stringify(sim.rules[710]?.fails));
  const had = simNight({ gameDir: g.dir, state: { ...STATE, hadEntries: ["C3"] }, seeds: SEEDS });
  check("built tonight: an entry that has had a row before is not placed again", !had.fatal && had.placedTonight.length === 0 && had.rules[710].failSeeds.length === 0, had.fatal ?? "");
});

// "Can it fire?" for a rule a player triggers: the actions a player could take are tried against the board, in the contexts the Worker gives each hook.
const WARM_HOOK = `  /** @rule 710.1 */
  actionAllowed(ctx, _actor, action) {
    if (action.kind !== "move" || !action.to) return null;
    const entry = ctx.catalog.find((e) => e.id === ctx.tiles.get(action.to.x, action.to.y, action.to.z)?.entry);
    if (!entry || attr(entry, "warm") !== true) return null;
    return (ctx.leftToday ?? []).some((t) => t.x === action.to.x && t.y === action.to.y && t.z === action.to.z) ? refuse("That tile is still warm: a piece left it today.", 409) : null;
  },
  /** @rule 710.1 */
  postNote(ctx) { return ctx.catalog.some((e) => e.id === "I1") ? null : refuse("There is nothing to write on yet."); },
`;
await run("can fire: a rule a player triggers is tried against the board", async () => {
  // The simulation's contexts are the Worker's: the option keys of lightContext and boardContext in src/engine/host.ts, read from its source.
  const hostSrc = readFileSync(join(ROOT, "src", "engine", "host.ts"), "utf8");
  const ctxKeys = (fn) => {
    const from = hostSrc.indexOf("makeContext({", hostSrc.indexOf(`function ${fn}(`)) + "makeContext({".length, parts = [];
    let depth = 0, cur = "";
    for (let k = from; k < hostSrc.length; k++) { const c = hostSrc[k]; if ("([{".includes(c)) depth++; if (")]}".includes(c)) { if (depth === 0) break; depth--; } if (c === "," && depth === 0) { parts.push(cur); cur = ""; } else cur += c; }
    return [...parts, cur].map((x) => x.trim()).filter(Boolean).flatMap((x) => (x === "...book" ? ["firstFinders", "itemNames", "spells"] : [/^([A-Za-z]+)/.exec(x)[1]])).sort().join();
  };
  check("can fire: the light context the simulation builds has the Worker's keys (host.ts lightContext), the catalog among them", ctxKeys("lightContext") === [...LIGHT_KEYS].sort().join() && LIGHT_KEYS.includes("catalog"), ctxKeys("lightContext"));
  check("can fire: the board context the simulation builds has the Worker's keys (host.ts boardContext)", ctxKeys("boardContext") === [...BOARD_KEYS].sort().join(), ctxKeys("boardContext"));

  const g = scratch("canfire");
  edit(g.dir, "rules/710.ts", (s) => s.replace('import { defineRule, effects } from "promptocracy/engine";', 'import { attr, defineRule, effects, refuse } from "promptocracy/engine";').replace("export default defineRule({", WARM_ATTR).replace("  /** @rule 710.1 */\n  afterAction", `${WARM_HOOK}  /** @rule 710.1 */\n  afterAction`));
  const board = { ...STATE, tiles: STATE.tiles.map((t) => (t.x === 1 && t.y === 0 ? { ...t, entry: "T1" } : t)) };
  // The stinky shape, live: the tile is on the board and the rule is in the game, but the entry was left unmarked.
  edit(g.dir, "catalog.json", withTile({}));
  const off = simActions({ gameDir: g.dir, state: board, rules: [710] });
  const vOff = actionVerdict({ hooks: { actionAllowed: off.rules?.[710]?.hooks.actionAllowed } }, off.trials);
  check("can fire: with the entry unmarked, no move a player could make (onto the tile, right after leaving it) makes the rule refuse: NOT seen to fire", !off.fatal && off.rules[710].hooks.actionAllowed.tried > 0 && off.rules[710].hooks.actionAllowed.refused === 0 && vOff.fires === null && /not seen/.test(vOff.line), off.fatal ?? vOff.line);
  edit(g.dir, "catalog.json", withTile({ warm: true }));
  const on = simActions({ gameDir: g.dir, state: board, rules: [710] });
  const vOn = actionVerdict({ hooks: { actionAllowed: on.rules?.[710]?.hooks.actionAllowed } }, on.trials);
  check("can fire: with the entry marked, leaving the tile and trying onto it the same day is refused by the rule, in its own words", !on.fatal && vOn.fires === true && /moves onto 1,0,0 \(T1\) right after a piece left that tile today, its actionAllowed hook refused \("That tile is still warm/.test(vOn.line), on.fatal ?? vOn.line);
  check("can fire: the same move without leaving the tile first is not refused (the refusal is the trigger's, not the tile's)", on.rules[710].hooks.actionAllowed.refused > 0 && on.rules[710].hooks.actionAllowed.refused < on.rules[710].hooks.actionAllowed.tried / 2);
  check("can fire: a move heals (afterAction acted) and a note is allowed in the light context, which carries the catalog", on.rules[710].hooks.afterAction.acted > 0 && on.rules[710].hooks.postNote.allowed > 0 && /afterAction hook acted/.test(actionVerdict(on.rules[710]).line), JSON.stringify(on.rules[710].hooks.postNote));
  check("can fire: only the rules asked for are tried", Object.keys(on.rules).join() === "710");
  // A hook that throws on an action a player could take is a NO.
  edit(g.dir, "rules/710.ts", (s) => s.replace("    if (action.kind !== \"move\" || !action.to) return null;", "    if (action.kind === \"vote\") return ctx.nobody.here;   // INJECTED: throws for a vote\n    if (action.kind !== \"move\" || !action.to) return null;"));
  const thrown = actionVerdict(simActions({ gameDir: g.dir, state: board, rules: [710] }).rules[710]);
  check("can fire: a hook that throws on an action a player could take is reported as NO, with the action and the error", thrown.fires === false && /NO: its actionAllowed hook throws when ana asks to vote/.test(thrown.line), thrown.line);
  check("waitsFor: a rule that names an entry by a commission that has no such entry yet is said to wait for it", waitsFor('const f = entryMadeBy(ctx.catalog, "W16", "item"), g = entryMadeBy(ctx.catalog, "W4", "item");', [{ id: "I1", kind: "item", madeBy: "W4" }]).join() === "W16's item");
  // In the morning's verification: the night's rule is reported by what the simulation saw.
  edit(g.dir, "rules/710.ts", (s) => s.replace("    if (action.kind === \"vote\") return ctx.nobody.here;   // INJECTED: throws for a vote\n", ""));
  edit(g.dir, "catalog.json", withTile({}));
  commit(g.dir, "W30: the warm tile"); git(["push", "-q", "origin", "HEAD:main"], g.dir);
  const s = site({}, { rules: readFileSync(join(g.dir, "RULES.md"), "utf8") });
  const v = await verify({ ...base(g, { fetchImpl: s.fetchImpl, state: board }), now: () => at("06:10") }, 3, [{ id: "W30", applied: true, rules: [710, 711] }], () => {});
  const r710 = v.items[0].rules.find((r) => r.rule === 710), r711 = v.items[0].rules.find((r) => r.rule === 711);
  check("can fire: verify reports a rule with a night hook and action hooks by both, and names the unset mark", /^yes: its night hook acted/.test(r710.fires) && /afterAction hook acted/.test(r710.on_action) && r710.inert?.join() === "warm", JSON.stringify(r710));
  check("can fire: verify no longer says 'not simulated' for a rule that acts on a player's action", !/not simulated/.test(r711.fires) && /^(yes|not seen|NO)/.test(r711.fires), JSON.stringify(r711));
  const text = reportText(SLUG, 3, { closed: "the day closed", verify: v });
  check("can fire: the morning report carries the action verdict and the mark that is missing", /on a player's action: yes: when ana moves/.test(text) && /NOTHING TO ACT ON: no catalog entry is marked warm/.test(text), text);
});

// ---- a deploy whose build fails after the claim (rule 107.8; Rickshaw day-8.8) ------------------------------------------
await run("fault 11: the deploy's build fails after the claim (a dynamic import in a test file, day-8.8)", async () => {
  const g = scratch("deploy-build");
  const BAD = '\nconst fs = await import("node:fs");\n';
  edit(g.dir, "rules/710.test.ts", (x) => x + BAD); commit(g.dir, "night 3: the proposals, and a test the build refuses");
  git(["push", "-q", "origin", "HEAD:main"], g.dir); git(["tag", "day-3"], g.dir); git(["push", "-q", "origin", "refs/tags/day-3"], g.dir);
  const claimed = git(["rev-parse", "HEAD"], g.dir).trim(), isoAt = (t, d) => new Date(at(t, d)).toISOString();
  const pend = { game: { day: 3 }, processed: [], not_applied: [], night: { day: 3, status: "deploying", last_error: null },
    job: { day: 3, status: "deploying", locked_at: isoAt("00:00"), deadline_at: isoAt("03:00"), deploy_deadline_at: isoAt("03:30"), commit_sha: claimed, deploy_live: false, passed: [] } };
  let refuse = 1;   // the re-claim route answers 503 once
  const s = site(() => pend, { postStatus: (path) => (path === "days/3/reclaim" && refuse-- > 0 ? 503 : 200) });
  const f = fixer([{ edit: [["rules/710.test.ts", (x) => x.replace(BAD, "")]], result: { fixed: true, what: "A test file loaded a module in a way the build refuses." } }]);
  const LOG = "12:00 Running custom build\n  'lint failed:\\n' +\n  '  warmed (day-3) rules/710.test.ts: line 9 uses a dynamic import()\\n',\nFailed: error occurred while running deploy command";
  const asked = [], deploys = [];
  const builds = async (q) => { asked.push(q); return { state: "failed", id: "build-1", log: buildLogError(LOG) }; };
  let clock = at("00:20");
  const o0 = base(g, { fetchImpl: s.fetchImpl, model: f.model, publish: true, deploy: async (d) => { deploys.push(d); return true; }, now: () => clock });
  await tick(o0); clock = at("00:40");
  const before = await tick(o0);
  check("deploy build, BEFORE (no reader of the Worker's builds, as #216 ran): the tick only says the deploy is slow; nothing is fixed, published or re-claimed",
    before.did.join() === "deploy not live after 15 minutes" && f.calls.length === 0 && deploys.length === 0 && s.posts.length === 0, JSON.stringify(before));
  const o = { ...o0, builds };
  clock = at("00:45");
  const t1 = await tick(o), fx = readState(o).nights[3].deploy_fixes?.[0];
  const main = git(["rev-parse", "refs/heads/main"], g.bare).trim();
  check("deploy build: the failed build is read (the newest since the night's lock), its cause is found in the game's own checks and fixed", t1.status === "ok" && asked[0]?.since === pend.job.locked_at && fx?.fixed && /dynamic import/.test(fx.error) && fx.found[0]?.kind === "check" && f.calls.length === 1, JSON.stringify({ t1, fx }).slice(0, 900));
  check("deploy build: the fix is on the game's main, tagged day-3.1, a new build is started, and History is told", main !== claimed && fx.publish?.sha === main && fx.publish.tag === "day-3.1" && git(["ls-remote", "--tags", g.bare], g.dir).includes("refs/tags/day-3.1") && deploys.length === 1 && s.posts.some((x) => x.path === "notice"), JSON.stringify(fx?.publish));
  check("deploy build: the game at the new head passes the bundler's checks", checkGame((git(["pull", "-q", "origin", "main"], g.dir), g.dir), "after").ok);
  const rc = s.posts.filter((x) => x.path === "days/3/reclaim");
  check("deploy build: the claim is moved to the fix (sha, the commit it replaces, the tag); a route that answers 503 is not taken for a yes", rc.length === 1 && rc[0].body.sha === main && rc[0].body.replaces === claimed && rc[0].body.tag === "day-3.1" && fx.reclaimed === false && fx.reclaim_status === 503, JSON.stringify({ rc, fx }).slice(0, 600));
  clock = at("00:50");
  const t2 = await tick(o), fx2 = readState(o).nights[3].deploy_fixes;
  check("deploy build: the next tick asks for the re-claim again and it lands; the same failed build is not fixed twice", s.posts.filter((x) => x.path === "days/3/reclaim").length === 2 && fx2.length === 1 && fx2[0].reclaimed === true && f.calls.length === 1 && deploys.length === 1 && /moved the claim/.test(t2.did.join()), JSON.stringify({ t2, fx2 }).slice(0, 600));
  pend.job = { ...pend.job, commit_sha: main };
  clock = at("00:55");
  const t3 = await tick(o);
  check("deploy build: once the Worker waits for the fix, nothing more is asked of it", t3.did.length === 0 && s.posts.filter((x) => x.path === "days/3/reclaim").length === 2, JSON.stringify(t3));
  check("deploy build: the morning report says what failed, what was fixed and that the claim moved", /The deploy's build failed after the claim/.test(reportText(SLUG, 3, readState(o).nights[3])) && /Published as day-3\.1; the claim was moved to it/.test(reportText(SLUG, 3, readState(o).nights[3])), reportText(SLUG, 3, readState(o).nights[3]));
  // A build that failed while the game passes here: started again, nothing changed, no re-claim. And never a fix the deploy deadline leaves no time for.
  const g2 = scratch("deploy-build-clean"), head2 = git(["rev-parse", "HEAD"], g2.dir).trim(), s2 = site({}), d2 = [];
  const job2 = { ...pend.job, commit_sha: head2 };
  const r2 = await deployFix(base(g2, { fetchImpl: s2.fetchImpl, publish: true, deploy: async (d) => { d2.push(d); return true; }, now: () => at("00:45") }), 3, job2, { id: "build-2", log: "the build machine ran out of disk" }, () => {});
  check("deploy build: a build that failed with a game that passes here is started again, and nothing is changed or re-claimed", r2.fixed === false && r2.retriggered === true && d2.length === 1 && s2.posts.length === 0 && git(["rev-parse", "refs/heads/main"], g2.bare).trim() === head2, JSON.stringify(r2));
  const r3 = await deployFix(base(g, { fetchImpl: s2.fetchImpl, publish: true, deploy: async () => true, now: () => at("03:25") }), 3, pend.job, { id: "build-3", log: "x" }, () => {});
  check("deploy build: no fix is started 8 minutes or less before the deploy deadline", r3.fixed === false && /deadline is too near/.test(r3.why), JSON.stringify(r3));
  // The reader of the Worker's builds, on a scripted API: the newest build of main since the lock, a pull request's build left out, the log's failing lines kept.
  const api = (builds) => async (url) => { const u = String(url); const body = /\/workers\/services\//.test(u) ? { default_environment: { script: { tag: "tag-1" } } } : /\/logs$/.test(u) ? { lines: LOG.split("\n").map((l, i) => [i, l]) } : builds; return { ok: true, status: 200, json: async () => ({ result: body }) }; };
  const env = { CLOUDFLARE_WORKERS_TOKEN: "t", CLOUDFLARE_ACCOUNT_ID: "a" }, B = (id, created_on, status, build_outcome, extra = {}) => ({ build_uuid: id, created_on, status, build_outcome, build_trigger_metadata: { branch: "main" }, ...extra });
  const rd = (list) => workerBuilds({ env, fetchImpl: api(list) })({ since: isoAt("00:00") });
  const failed = await rd([B("old", isoAt("23:50", "2026-12-02"), "stopped", "success"), B("mine", isoAt("00:12"), "stopped", "fail"), B("pr", isoAt("00:30"), "stopped", "success", { pull_request: { number: 9 } })]);
  check("builds: the newest build of main since the lock is the failed one, with the lines of its log that say why", failed.state === "failed" && failed.id === "mine" && /dynamic import/.test(failed.log) && /lint failed/.test(failed.log), JSON.stringify(failed));
  check("builds: running, green and none are told apart; without its keys the reader throws", (await rd([B("r", isoAt("00:12"), "running", null)])).state === "running" && (await rd([B("g", isoAt("00:12"), "stopped", "success")])).state === "success" && (await rd([B("old", isoAt("23:50", "2026-12-02"), "stopped", "fail")])).state === "none"
    && await workerBuilds({ env: {}, fetchImpl: api([]) })({ since: isoAt("00:00") }).then(() => false, () => true));
});

// ---- a failure only the platform can fix (rule 107.4; Buster 2026-12-02: "that's what you MUST do") ------------------------
/** A scratch platform: this checkout's files as their own repo with a local bare remote, after `inject` changed them. */
function scratchPlatform(name, inject) {
  const base = join(TMP, `${++seq}-${name}`), seed = join(base, "seed"), bare = join(base, "platform.git");
  mkdirSync(seed, { recursive: true });
  for (const f of git(["ls-files", "-z", "--cached", "--others", "--exclude-standard"], ROOT).split("\0").filter(Boolean)) {
    if (!existsSync(join(ROOT, f))) continue;
    mkdirSync(dirname(join(seed, f)), { recursive: true }); cpSync(join(ROOT, f), join(seed, f));
  }
  inject(seed);
  git(["init", "-q", "-b", "main"], seed); git(["add", "-A"], seed); git(["commit", "-q", "-m", "the platform"], seed);
  git(["clone", "-q", "--bare", seed, bare], base);
  git(["config", "gc.auto", "0"], bare);   // a push must not start a repack behind the next clone's back
  return { bare };
}
// The clone gets this checkout's packages (the bundler's lint needs them), kept out of git's sight.
const linkPackages = (plat) => { symlinkSync(join(ROOT, "node_modules"), join(plat, "node_modules")); appendFileSync(join(plat, ".git", "info", "exclude"), "\nnode_modules\n"); };
/** A scripted forge on the bare remote: a merge moves its main to the branch's commit. `script`: what checks and deployed answer, in order (then success). */
function forge(bare, script = {}) {
  const calls = [], prs = [];
  return { calls, prs,
    openPr: async (x) => { calls.push("openPr"); prs.push(x); return { number: 7, url: "https://forge.invalid/pull/7" }; },
    checks: async () => { calls.push("checks"); return script.checks?.shift() ?? { state: "success" }; },
    dispatch: async () => { calls.push("dispatch"); },
    merge: async ({ sha }) => { calls.push("merge"); git(["update-ref", "refs/heads/main", sha], bare); return { sha }; },
    deployed: async () => { calls.push("deployed"); return script.deployed?.shift() ?? "success"; } };
}
const HEAL = '        case "heal": {\n', HEAL_BAD = `${HEAL}          if (e.hearts === 2) throw new Error("heal: the night gives one heart at a time");   // INJECTED\n`;
const HEAL_DROP = `${HEAL}          if (e.hearts === 2) break;   // INJECTED: dropped\n`;
const A_TEST = ["tests/night-heal-two.mjs", "// a heal of two hearts at night\n"];

await run("fault 12: a failure only the platform can fix (the night engine refuses what a rule's voted words do)", async () => {
  const g = scratch("platform");
  git(["push", "-q", "origin", "HEAD:main"], g.dir);
  const plat = scratchPlatform("platform-repo", (seed) => edit(seed, "src/engine/board-night.js", (x) => { if (!x.includes(HEAL)) throw new Error("the heal case moved"); return x.replace(HEAL, HEAL_BAD); }));
  const ERR = "rule 710 (night) failed: heal: the night gives one heart at a time";
  const pend = { game: { day: 3 }, job: null, processed: [], not_applied: [], night: { day: 3, status: "processing", last_error: ERR, board_at: null } };
  const decline = { result: { fixed: false, needs_platform: "The night must take a heal of two hearts." } };
  const good = { edit: [["src/engine/board-night.js", (x) => x.replace(HEAL_BAD, HEAL)]], write: [A_TEST], result: { fixed: true, what: "The night refused a heal of two hearts." } };
  // BEFORE (the supervisor without the platform switch, as #216 ran): the game's fixer says it needs the platform, and that is where it ends.
  const s0 = site(pend), f0 = fixer([decline]), fg0 = forge(plat.bare);
  const o0 = base(g, { fetchImpl: s0.fetchImpl, model: f0.model, publish: true, deploy: async () => true, now: () => at("00:40"), stateDir: join(g.dir, "..", "state-before"), forge: fg0, platformRepoUrl: plat.bare });
  const b1 = await tick(o0), n0 = readState(o0).nights[3];
  check("platform, BEFORE (the switch off): the board's failure is reported as the platform's and nothing is done about it", b1.status === "ok" && n0.board?.[0]?.needsPlatform && !n0.platform && fg0.calls.length === 0 && /It needs the platform/.test(reportText(SLUG, 3, n0)), JSON.stringify({ b1, n0 }).slice(0, 700));
  // AFTER: the same night with the switch on.
  let clock = at("00:40");
  const s = site(pend), f = fixer([decline, good]), checksRan = [];
  const fg = forge(plat.bare, { checks: [{ state: "none" }, { state: "none" }, { state: "pending" }], deployed: ["pending"] });
  const updated = [];
  const o = base(g, { fetchImpl: s.fetchImpl, model: f.model, publish: true, platform: true, deploy: async () => true, now: () => clock, forge: fg, platformRepoUrl: plat.bare, platformInstall: linkPackages,
    platformChecks: async (dir, changed) => { checksRan.push(changed); return { ok: true, out: "the scripted checks" }; }, updateCheckout: async (rec) => { updated.push(rec.merged); return "updated (scripted)"; } });
  const t1 = await tick(o);
  let rec = readState(o).nights[3].platform?.[0];
  check("platform: the failure is reproduced on the platform's main, fixed there, and opened as a pull request (nothing merged yet)", t1.status === "ok" && rec?.stage === "ci" && rec.rule === 710 && rec.pr?.number === 7 && fg.calls.join() === "openPr" && f.calls.length === 2 && /opened a platform fix/.test(t1.did.join()), JSON.stringify({ t1, rec }).slice(0, 900));
  check("platform: the fixer was shown the failure, what the game needs and the rule's own code", /one heart at a time/.test(f.calls[1].prompt) && /The night must take a heal of two hearts/.test(f.calls[1].prompt) && /weakest/.test(f.calls[1].prompt));
  const branchSha = rec ? git(["rev-parse", `refs/heads/${rec.branch}`], plat.bare, { allowFail: true })?.trim() : null;
  check("platform: the branch is pushed with one commit that changes only the engine file and its test; the platform's main is untouched; the patch is kept", branchSha === rec?.sha && rec.files.sort().join() === "src/engine/board-night.js,tests/night-heal-two.mjs" && git(["show", "refs/heads/main:src/engine/board-night.js"], plat.bare).includes("INJECTED") && existsSync(join(o.stateDir, `${SLUG}.night-3.platform-fix.patch`)) && checksRan.length === 1, JSON.stringify({ branchSha, rec }).slice(0, 500));
  check("platform: the pull request's first line names the platform and who merges", /^\*\*Platform: Worker \(night engine\)\.\*\* Merging: the night supervisor merges this itself once CI is green/.test(fg.prs[0]?.body ?? "") && /Night-Platform-Fix: rule 710/.test(git(["log", "-1", "--format=%B", rec.sha], plat.bare)));
  const step = async (hhmm) => { clock = at(hhmm); const t = await tick(o); rec = readState(o).nights[3].platform[0]; return t; };
  await step("00:45");
  check("platform: CI has not started and it is early: wait", rec.stage === "ci" && !rec.dispatched && fg.calls.join() === "openPr,checks");
  await step("00:50");
  check("platform: CI still has not started after 6 minutes: it is started by hand, once", rec.stage === "ci" && !!rec.dispatched && fg.calls.filter((c) => c === "dispatch").length === 1);
  await step("00:55");
  check("platform: CI is running: nothing is merged", rec.stage === "ci" && !fg.calls.includes("merge"));
  await step("01:00");
  check("platform: CI is green: merged (the platform's main is the fix), now waiting for the deploy", rec.stage === "deploying" && rec.merged === rec.sha && git(["rev-parse", "refs/heads/main"], plat.bare).trim() === rec.sha && !s.posts.some((x) => x.path === "notice"));
  await step("01:05");
  check("platform: the deploy of the merge is not live yet: wait, History not told", rec.stage === "deploying" && !s.posts.some((x) => x.path === "notice"));
  const t7 = await step("01:10");
  check("platform: the deploy is live: History is told once, the mini's checkout is moved to the fix, and the board is left to the Worker's own retry", rec.stage === "live" && s.posts.filter((x) => x.path === "notice" && /fixed the platform at night: The night refused a heal of two hearts/.test(x.body.body)).length === 1 && updated.join() === rec.merged && rec.checkout === "updated (scripted)" && /live/.test(t7.did.join()), JSON.stringify({ t7, rec }).slice(0, 600));
  check("platform: the fixed platform's main no longer has the fault", !git(["show", "refs/heads/main:src/engine/board-night.js"], plat.bare).includes("INJECTED"));
  const t8 = await step("01:15");
  check("platform: nothing is done twice (no second fix, merge or notice)", t8.did.length === 0 && fg.calls.filter((c) => c === "merge").length === 1 && f.calls.length === 2 && s.posts.filter((x) => x.path === "notice").length === 1, JSON.stringify(t8));
  check("platform: the morning report says it was fixed and is live, with the pull request", /## The platform\n- FIXED and live: The night refused a heal of two hearts\. https:\/\/forge\.invalid\/pull\/7/.test(reportText(SLUG, 3, readState(o).nights[3])), reportText(SLUG, 3, readState(o).nights[3]));

  // The guards, on the platform as it was (with the fault): each bad fix is thrown away and the fixer is told why.
  const plat2 = scratchPlatform("platform-guards", (seed) => edit(seed, "src/engine/board-night.js", (x) => x.replace(HEAL, HEAL_BAD)));
  const tryFix = async (steps, problem = { kind: "night_rule", rule: 710, error: ERR }, extra = {}) => {
    const fx = fixer(steps), fgx = forge(plat2.bare), logs = [];
    const r = await fixPlatform(base(g, { fetchImpl: s.fetchImpl, model: fx.model, now: () => at("00:40"), forge: fgx, platformRepoUrl: plat2.bare, platformInstall: linkPackages, platformChecks: async () => ({ ok: true, out: "scripted" }), ...extra }), 3, problem, (e) => logs.push(e));
    return { r, fx, fgx, logs, whys: logs.filter((e) => e.event === "platform_fix_attempt").map((e) => e.why) };
  };
  const outside = await tryFix([{ ...good, edit: [...good.edit, ["wrangler.toml", (x) => `${x}\n# night\n`]] }, { ...good, write: [] }, good], { kind: "board", error: "the board failed and named no rule" }, { platformAttempts: 3 });
  check("platform guard: a failure that names no rule is found in the simulation (rule 710); a fix that touches wrangler.toml, then one with no test, are thrown away; the third is taken",
    outside.r.stage === "ci" && outside.r.rule === 710 && /may change only/.test(outside.whys[0]) && /no test was added/.test(outside.whys[1]) && outside.fx.calls.length === 3 && /thrown away/.test(outside.fx.calls[1].prompt), JSON.stringify({ r: outside.r, whys: outside.whys }).slice(0, 700));
  const drop = await tryFix([{ ...good, edit: [["src/engine/board-night.js", (x) => x.replace(HEAL_BAD, HEAL_DROP)]] }]);
  check("platform guard: a platform that drops what the rule does (no error, no heal) has hidden the failure: refused, no pull request", drop.r.stage === "not_fixed" && /does nothing on every night where it used to fail/.test(drop.whys.join()) && drop.fgx.calls.length === 0, JSON.stringify({ r: drop.r, whys: drop.whys }).slice(0, 700));
  // What the board writes, not only what the rules return (Codex on #222): the heal is fixed, and the board's record of rule 712's place is changed for effects that came back the same.
  const PLACE = "          ops.push({ ...o, tmp: tmpId });\n";
  const rewrote = await tryFix([{ ...good, edit: [...good.edit, ["src/engine/board-night.js", (y) => { if (!y.includes(PLACE)) throw new Error("the place case moved"); return y.replace(PLACE, "          ops.push({ ...o, tmp: tmpId, note: \"INJECTED\" });\n"); }]] }]);
  check("platform guard: a fix that also changes what the board writes for effects a rule returned unchanged is refused, though the effects (the rules' own output) are identical", rewrote.r.stage === "not_fixed" && /what the board writes for rule 712 differs/.test(rewrote.whys.join()) && rewrote.fgx.calls.length === 0, JSON.stringify({ r: rewrote.r, whys: rewrote.whys }).slice(0, 700));
  check("platform units: appliedGuard compares only what both simulations carry", appliedGuard({ rules: { 1: { sig: { 0: "a" }, opsSig: { 0: "x" } } }, clean: [0], final: { 0: "f" } }, { rules: { 1: { sig: { 0: "a" }, opsSig: { 0: "x" } } }, final: { 0: "f" } }).length === 0
    && appliedGuard({ rules: { 1: { sig: { 0: "a" }, opsSig: { 0: "x" } } }, clean: [0], final: { 0: "f" } }, { rules: { 1: { sig: { 0: "a" }, opsSig: { 0: "y" } } }, final: { 0: "g" } }).length === 2
    && appliedGuard({ rules: { 1: { sig: { 0: "a" }, opsSig: { 0: "x" } } }, clean: [0], final: { 0: "f" } }, { rules: { 1: { sig: { 0: "b" }, opsSig: { 0: "y" } } }, final: {} }).length === 0 && appliedGuard({ rules: { 1: { sig: {} } }, clean: [0] }, { rules: {}, final: {} }).length === 0);
  const sql = await tryFix([{ ...good, edit: [...good.edit, ["src/engine/host.ts", (x) => `${x}\n// db.exec("ALTER TABLE creatures ADD COLUMN mood TEXT")\n`]] }]);
  check("platform guard: a fix that changes the shape of the database is refused (never a migration at night)", sql.r.stage === "not_fixed" && /shape of the database/.test(sql.whys.join()) && sql.fgx.calls.length === 0, JSON.stringify(sql.whys));
  const mig = await tryFix([{ result: { fixed: false, needs_migration: "creatures need a mood column" } }]);
  check("platform guard: a fixer that says it needs a migration ends it: reported, nothing opened", mig.r.stage === "declined" && /mood column/.test(mig.r.needsMigration) && mig.fgx.calls.length === 0 && /It needs a migration: do it by day/.test(reportText(SLUG, 3, { platform: [mig.r] })), JSON.stringify(mig.r));
  const redChecks = await tryFix([good], undefined, { platformChecks: async () => ({ ok: false, out: "node scripts/ci-shard.mjs --fast failed" }), platformAttempts: 1 });
  check("platform guard: a fix the platform's own fast tests refuse is thrown away", redChecks.r.stage === "not_fixed" && /platform's checks fail/.test(redChecks.whys.join()) && redChecks.fgx.calls.length === 0);
  const noRepro = await tryFix([good], { kind: "night_rule", rule: 712, error: "rule 712 (night) failed: something the simulation does not show" });
  check("platform guard: a failure the simulation does not show on the platform's main is not fixed blind (the fixer is never called)", noRepro.r.stage === "not_reproduced" && noRepro.fx.calls.length === 0 && noRepro.fgx.calls.length === 0, JSON.stringify(noRepro.r));
  // The walk's other ends: red CI is never merged; the budget ends it; a step that throws is tried again on the next tick.
  const open = { stage: "ci", night: 3, started: new Date(at("00:40")).toISOString(), pr: { number: 7, url: "u" }, sha: "x", what: "w" };
  const red = forge(plat2.bare, { checks: [{ state: "failure", failed: ["fast"] }] });
  const r1 = await platformStep({ forge: red, now: () => at("00:50") }, open);
  const late = forge(plat2.bare);
  const r2 = await platformStep({ forge: late, now: () => at("00:40") + (PLATFORM_BUDGET_MIN + 1) * 60_000 }, open);
  const r3 = await platformStep({ forge: { checks: async () => { throw new Error("gh: 502"); } }, now: () => at("00:50") }, open);
  check("platform walk: red CI ends it unmerged; past its budget nothing more is merged; a forge error is one failed step, not the end", r1.stage === "failed" && /CI failed on the fix \(fast\)/.test(r1.why) && !red.calls.includes("merge") && r2.stage === "timeout" && late.calls.length === 0 && r3.stage === "ci" && r3.step_errors === 1, JSON.stringify([r1, r2, r3]).slice(0, 600));
  const builtRed = await platformStep({ forge: forge(plat2.bare, { deployed: ["failure"] }), now: () => at("01:00") }, { ...open, stage: "deploying", merged: "m" });
  check("platform walk: a merge whose build fails is reported as NOT live, and the report says the pull request is merged", builtRed.stage === "failed" && /NOT live/.test(builtRed.why) && /\(MERGED\)/.test(reportText(SLUG, 3, { platform: [builtRed] })), JSON.stringify(builtRed));
  // Units.
  check("platform units: paths", platformPathProblem(["src/engine/a.js", "tests/a.mjs"]) === null && /may change only/.test(platformPathProblem(["migrations/0042.sql", "tests/a.mjs"])) && /may change only/.test(platformPathProblem(["moderator/supervisor.mjs", "tests/a.mjs"])) && /only tests/.test(platformPathProblem(["tests/a.mjs"])) && /no test/.test(platformPathProblem(["src/lib/day.ts"])));
  check("platform units: the diff (size outside tests, the database's shape)", platformDiffProblem("+++ b/src/engine/a.js\n+const a = 1;\n-const a = 2;\n") === null && /shape of the database/.test(platformDiffProblem("+++ b/src/engine/host.ts\n+  CREATE TABLE x (id)")) && platformDiffProblem("+++ b/tests/a.mjs\n+  CREATE TABLE x (id)") === null
    && /lines outside tests/.test(platformDiffProblem(`+++ b/src/engine/a.js\n${"+x\n".repeat(121)}`)) && platformDiffProblem(`+++ b/tests/a.mjs\n${"+x\n".repeat(500)}`) === null);
  const R = (name, status, conclusion, workflowName = "test") => ({ name, status, conclusion, workflowName });
  check("platform units: GitHub's rollup (none until an Actions run exists; red at once; green only when all have ended)", rollupState([]).state === "none" && rollupState([{ name: "Workers Builds: promptocracy", status: "COMPLETED", conclusion: "SUCCESS" }]).state === "none"
    && rollupState([R("fast", "IN_PROGRESS", "")]).state === "pending" && rollupState([R("fast", "COMPLETED", "SUCCESS"), R("test", "QUEUED", "")]).state === "pending" && rollupState([R("fast", "COMPLETED", "FAILURE"), R("test", "QUEUED", "")]).state === "failure"
    && rollupState([R("fast", "COMPLETED", "SUCCESS"), R("test", "COMPLETED", "SKIPPED")]).state === "success" && rollupState([R("fast", "COMPLETED", "SKIPPED")]).state === "none");
  // Seen for real on #221 (2026-12-02): the run of the draft push was cancelled when the pull request was marked ready, and both runs of `fast` are in the rollup.
  check("platform units: a run that a newer run of the same check replaced does not count (cancelled, then green: green; green, then red: red)",
    rollupState([{ ...R("fast", "COMPLETED", "CANCELLED"), startedAt: "2026-12-02T23:36:10Z" }, { ...R("fast", "COMPLETED", "SUCCESS"), startedAt: "2026-12-02T23:38:00Z" }]).state === "success"
    && rollupState([{ ...R("fast", "COMPLETED", "SUCCESS"), startedAt: "2026-12-02T23:36:10Z" }, { ...R("fast", "COMPLETED", "FAILURE"), startedAt: "2026-12-02T23:38:00Z" }]).state === "failure");
  check("platform units: the switch is the manifest's, and the command line wins", flagsFor([], { supervisor: { platform: true } }).platform === true && flagsFor(["--no-platform"], { supervisor: { platform: true } }).platform === false && flagsFor([], { supervisor: { publish: true } }).platform === false);
});

// ---- 1. the dry run starts what launchd starts --------------------------------------------------------------------------------------------------------------------
// Night 9 (2026-12-03 00:02): process-day.mjs died at import with exit 13; the dry run ran supervisor.mjs as ITS entry and was green. The launcher below is a fixture
// (a bash script that stands in for run.sh); the last two checks run the REAL run.sh (and, through it, the real process-day.mjs) against a dead API.
await run("the dry run starts the moderator's own launcher in its dry mode, against a scratch state folder", async () => {
  const dirs = join(TMP, "launchers"); mkdirSync(dirs, { recursive: true });
  const launcher = (name, body) => { const p = join(dirs, `${name}.sh`); writeFileSync(p, `#!/bin/bash\n${body}\n`); return p; };
  const g = scratch("launcher");
  const o0 = base(g, { model: fixer([{}]).model, now: () => at("21:00", "2026-12-02") });
  mkdirSync(o0.stateDir, { recursive: true });
  writeFileSync(join(o0.stateDir, `${SLUG}.state.json`), JSON.stringify({ settled: [7] })); writeFileSync(join(o0.stateDir, "register.json"), "{}");
  const seen = join(dirs, "seen.txt");
  const good = launcher("good", `echo "$@" > ${seen}; echo "$MODERATOR_STATE_DIR" >> ${seen}; echo "$MODERATOR_NOTIFY_DIR" >> ${seen}; cat "$MODERATOR_STATE_DIR/${SLUG}.state.json" >> ${seen}; echo "x" > "$MODERATOR_STATE_DIR/${SLUG}.lock"; echo "x" > "$MODERATOR_STATE_DIR/${SLUG}.night.jsonl"; echo '{"status":"idle"}'`);
  const crash = launcher("crash", `echo "(node:123) Warning: Detected unsettled top-level await at file:///x/process-day.mjs:2148" >&2; echo "const sup = await import('./supervisor.mjs');" >&2; exit 13`);
  const f = fixer([{}]);
  const live0 = readdirSync(o0.stateDir).sort().join();

  const ok = await dryRun({ ...o0, model: f.model, launcher: good }, 3, () => {});
  const args = existsSync(seen) ? readFileSync(seen, "utf8").split("\n") : [];
  check("launcher: the dry run starts it with the game's slug and --dry-run", args[0] === `${SLUG} --dry-run`, args[0]);
  check("launcher: its state and notification folders are scratch ones, with the live state file copied in", args[1] && !args[1].startsWith(o0.stateDir) && args[2] && args[2].startsWith(args[1]) && args[3] === JSON.stringify({ settled: [7] }), args.join(" | "));
  check("launcher: what it wrote (lock, night log) is gone with the scratch folder and the live folder is as it was", readdirSync(o0.stateDir).sort().join() === live0 && !existsSync(args[1]), readdirSync(o0.stateDir).join());
  check("launcher: a start that exits 0 leaves the dry run green, with no model call", ok.ok === true && ok.launcher?.ok === true && f.calls.length === 0, JSON.stringify(ok).slice(0, 400));

  const bad = await dryRun({ ...o0, model: f.model, launcher: crash }, 3, () => {});
  const lp = bad.left.find((p) => p.kind === "moderator_start");
  check("launcher: a start that dies (exit 13) fails the dry run, naming the exit code and the stderr tail", bad.ok === false && lp && /exit 13/.test(lp.error) && /unsettled top-level await/.test(lp.error) && /import\('\.\/supervisor\.mjs'\)/.test(lp.error), JSON.stringify(bad.left));
  check("launcher: it is found (for the report) and not given to the model fixer", bad.found[0]?.kind === "moderator_start" && f.calls.length === 0 && /needs Chalant/.test(lp.why), JSON.stringify([bad.found, f.calls.length]));
  const rep = reportText(SLUG, 3, { dry: bad, closed: "the day closed" });
  check("launcher: the morning report lists it among what was caught and NOT fixed", /the evening dry run: .*moderator's own start failed.*exit 13/.test(rep) && /## NOT fixed/.test(rep) && /needs Chalant/.test(rep), rep);

  const none = await dryRun({ ...o0, model: f.model, launcher: join(dirs, "does-not-exist.sh") }, 3, () => {});
  check("launcher: a launcher that is not there fails the dry run too (exit 127)", none.ok === false && /exit 127/.test(none.left[0]?.error ?? ""), JSON.stringify(none.left));
  const hung = await launcherCheck({ ...o0, launcher: launcher("hang", "sleep 30"), launchMin: 0.02 });
  check("launcher: a start that does not end in time is killed and fails", hung.ok === false && /did not end/.test(hung.error), JSON.stringify(hung));
  // Codex on #227: a timeout killed only the bash wrapper; its child (process-day.mjs, a model call) went on running. The whole process group must go.
  const kidPid = join(dirs, "kid.pid");
  const tree = await launcherCheck({ ...o0, launcher: launcher("tree", `sleep 300 & echo $! > ${kidPid}; wait`), launchMin: 0.02 });
  const kid = existsSync(kidPid) ? Number(readFileSync(kidPid, "utf8").trim()) : 0;
  await new Promise((r) => setTimeout(r, 300));
  let kidAlive = false; try { process.kill(kid, 0); kidAlive = true; } catch { /* gone */ }
  if (kidAlive) { try { process.kill(kid, "SIGKILL"); } catch { /* gone */ } }
  check("launcher: a timed-out start takes its children with it (the launcher's whole process group is killed)", tree.ok === false && kid > 0 && !kidAlive, JSON.stringify({ tree, kid, kidAlive }));
  check("launcher: a tick with no launcher (a test's) starts nothing", (await launcherCheck(o0)) === null && (await dryRun({ ...o0, model: f.model }, 3, () => {})).launcher === undefined);

  // The tick: at 21:00 the failing start is a dry-run problem, retried on the next ticks like any other (4 tries a night), and never run against the live folder.
  const s = site(() => ({ game: { day: 3 }, job: null, processed: [{ n: 2, status: "done" }], not_applied: [] }), { rules: null });
  let clock = at("21:00", "2026-12-02");
  const o = base(scratch("launcher-tick"), { fetchImpl: s.fetchImpl, model: f.model, now: () => clock, launcher: crash });
  const t = await tick(o);
  check("launcher: the tick at 21:00 says the dry run has a problem left", /dry run: 1 problem\(s\) left/.test(t.did.join()) && readState(o).nights[3].dry.left[0].kind === "moderator_start", JSON.stringify({ t, dry: readState(o).nights[3]?.dry?.left }));
  // The evening notification: one file per failing night, in a TEMP notifications folder, never ~/chalantbot/_notifications.
  const nd = o.notifyDir;
  check("launcher: guard: the notifications folder is a temp one, not under ~/chalantbot", !resolve(nd).startsWith(join(realpathSync(homedir()), "chalantbot")) && resolve(nd).startsWith(TMP), nd);
  const notes = () => (existsSync(nd) ? readdirSync(nd).filter((x) => /-promptocracy-moderator-launcher-failed-day-3\.md$/.test(x)) : []);
  check("launcher: a failing check at 21:00 writes exactly one Promptocracy notification file", notes().length === 1 && /exit 13/.test(readFileSync(join(nd, notes()[0]), "utf8")), JSON.stringify(readdirSync(nd)));
  clock += 11 * 60_000; await tick(o);
  check("launcher: a second failing tick the same night still leaves one", notes().length === 1, JSON.stringify(readdirSync(nd)));
  const gp = scratch("launcher-pass"), pass1 = await dryRun({ ...base(gp, { now: () => at("21:00", "2026-12-02") }), model: f.model, launcher: good }, 3, () => {});
  check("launcher: a passing check writes no notification", pass1.ok === true && !existsSync(join(gp.dir, "..", "notify")), JSON.stringify(pass1).slice(0, 200));
});

await run("run.sh --dry-run: the real launcher runs the real entry in its dry mode, keeps its exit code, and starts no supervisor tick", async () => {
  const home = join(TMP, "home-runsh");
  mkdirSync(join(home, "chalantbot"), { recursive: true });
  writeFileSync(join(home, "chalantbot", ".env"), "CLAUDE_API_KEY=sk-ant-oat01-not-a-real-token\nPROMPTOCRACY_MODERATOR_TOKEN_ENTRY_TEST=t\n");
  // MODERATOR_NO_SYNC: the real run.sh must not fetch or fast-forward the checkout this test runs from (moderator/sync-checkout.sh has its own test).
  const envFor = (stateDir) => ({ PATH: process.env.PATH, HOME: home, MODERATOR_NO_SYNC: "1", MODERATOR_NODE: process.execPath, MODERATOR_STATE_DIR: stateDir, MODERATOR_NOTIFY_DIR: join(stateDir, "notify"), PROMPTOCRACY_API: "http://127.0.0.1:9", PROMPTOCRACY_GAME_REPO_ENTRY_TEST: join(stateDir, "no-such-repo.git") });
  const go = (script, stateDir, extra = []) => spawnSync("/bin/bash", [script, "entry-test", ...extra], { encoding: "utf8", timeout: 120_000, env: envFor(stateDir) });
  // The real entry, against a dead API: the dry run gets as far as the site's pending route (exit 1), and nothing else the launcher does at midnight is started.
  const st1 = join(TMP, "runsh-real"); mkdirSync(st1, { recursive: true });
  const r1 = go(join(ROOT, "moderator", "run.sh"), st1, ["--dry-run"]);
  check("run.sh --dry-run: the real process-day.mjs is started and reaches the run (exit 1 from the dead API, not 13)", r1.status === 1 && !/unsettled top-level await/i.test(r1.stderr), `exit ${r1.status}: ${r1.stderr.split("\n").slice(0, 3).join(" | ")}`);
  check("run.sh --dry-run: no supervisor tick is started and no reschedule flag is touched", !existsSync(join(st1, "entry-test.supervisor.jsonl")) && !existsSync(join(st1, "reschedule.flag")), readdirSync(st1).join());
  // A stand-in entry that dies at import: its exit code comes out of run.sh as it is (it used to be collapsed to 1).
  const stub = join(TMP, "runsh-stub"); mkdirSync(stub, { recursive: true });
  cpSync(join(ROOT, "moderator", "run.sh"), join(stub, "run.sh"));
  writeFileSync(join(stub, "process-day.mjs"), 'console.error("Warning: Detected unsettled top-level await at file:///x/process-day.mjs:2148"); process.exit(13);\n');
  const st2 = join(TMP, "runsh-stub-state"); mkdirSync(st2, { recursive: true });
  const r2 = go(join(stub, "run.sh"), st2, ["--dry-run"]);
  check("run.sh: the exit code of a start that dies is kept (13), with its stderr", r2.status === 13 && /unsettled top-level await/.test(r2.stderr), `exit ${r2.status}: ${r2.stderr}`);
});

// ---- 2. a moderator that dies the same way twice is a fixer case ---------------------------------------------------------------------------------------------
await run("a restart that dies the same way twice is not restarted a third time: it goes to the fixer", async () => {
  const runs = join(TMP, "restart-runs"); mkdirSync(runs, { recursive: true });
  const job = { day: 3, status: "processing", locked_at: new Date(at("00:01")).toISOString(), passed: [], builds: [] };
  const pend = { game: { day: 3 }, processed: [{ n: 2, status: "done" }], not_applied: [], job, night: { day: 3, status: "processing", last_error: null } };
  /** A moderator that dies on each restart as `deaths[n]` says (in turn, round and round; {code, text}; null: no exit recorded); the clock steps ten minutes at a time. */
  async function night(name, deaths, { realFixer = false, steps = 7 } = {}) {
    const g = scratch(name), s = site(pend);
    let clock = at("00:09"), n = 0; const fixed = [];
    const o = base(g, { fetchImpl: s.fetchImpl, restart: true, now: () => clock, ...(realFixer ? {} : { fixDeath: async (a) => { fixed.push(a.death); return { fixed: false, why: "a stand-in fixer" }; } }),
      startModerator: () => { const d = deaths[n % deaths.length], log = join(runs, `${name}-${n}.log`), exit = `${log}.exit`; n++; if (d) { writeFileSync(log, d.text); writeFileSync(exit, `${d.code}\n`); } return { log, exit }; } });
    const ticks = [];
    for (let i = 0; i < steps; i++) { ticks.push(await tick(o)); clock += 11 * 60_000; }
    return { o, started: n, fixed, ticks, night: readState(o).nights[3] };
  }
  let pidSeq = 4000; // a fresh process id per death, as in life
  const TLA = (at) => ({ code: 13, text: `(node:${pidSeq += 17}) Warning: Detected unsettled top-level await at file:///x/process-day.mjs:2148 on ${at}\nconst sup = await import("./supervisor.mjs");\n` });
  // The night-9 shape: every restart dies of the same exit 13.
  const same = await night("same", [TLA("2026-12-03T00:09:11.000Z"), TLA("2026-12-03T00:20:42.000Z")]);
  check("restart: two restarts that die the same way (exit 13, the same first line, the times differing) are the last: no third start", same.started === 2 && same.night.restarts.length === 2, `started ${same.started}`);
  check("restart: the fixer is invoked once, with the exit code and the line", same.fixed.length === 1 && same.fixed[0].code === 13 && /unsettled top-level await/.test(same.fixed[0].line), JSON.stringify(same.fixed));
  check("restart: the halt is recorded for the report, and the tick says so", same.night.restart_halt?.code === 13 && same.night.restart_halt.restarts === 2 && same.night.restart_halt.fix?.why === "a stand-in fixer" && same.ticks.some((t) => /died the same way on two restarts/.test(t.did.join())), JSON.stringify(same.night.restart_halt));
  const rep = reportText(SLUG, 3, same.night);
  check("restart: the report says it was not started a third time, why, and that it is not fixed", /started again 2 time/.test(rep) && /NOT started a third time/.test(rep) && /exit 13/.test(rep) && /Not fixed: a stand-in fixer/.test(rep), rep);
  // A death that differs (another exit code, or another line) is not "the same": the restarts go on, up to the cap.
  const code = await night("diff-code", [TLA("a"), { code: 1, text: "Error: connect ECONNREFUSED\n" }, { code: 2, text: "SyntaxError: x\n" }, { code: 3, text: "Error: y\n" }, { code: 4, text: "Error: z\n" }, { code: 5, text: "Error: w\n" }], { steps: 9 });
  check("restart: deaths that differ keep being restarted, up to the cap, and the fixer is not called", code.started === RESTART_CAP && code.fixed.length === 0 && !code.night.restart_halt, `started ${code.started}`);
  const line = await night("diff-line", [{ code: 13, text: "Error: one\n" }, { code: 13, text: "Error: two\n" }], { steps: 5 });
  check("restart: the same exit code with another first line is not the same death", line.started >= 3 && line.fixed.length === 0, `started ${line.started}`);
  const none = await night("no-exit", [null], { steps: 5 });
  check("restart: a restart that left no exit code (still running, or killed) is not a death to compare", none.started >= 3 && none.fixed.length === 0, `started ${none.started}`);
  const one = await night("alternate", [TLA("2026-12-03T00:09:00.000Z"), { code: 1, text: "Error: other\n" }, TLA("2026-12-03T00:31:00.000Z"), TLA("2026-12-03T00:42:00.000Z")], { steps: 8 });
  check("restart: the two LATEST deaths are the ones compared (13, 1, 13, 13: halted after the fourth start, not before)", one.started === 4 && one.fixed.length === 1, `started ${one.started}`);
  // Codex on #227: four different deaths, then the 5th and 6th die the same way. The restarts are at the cap, but the repeat still goes to the fixer.
  const capped = await night("at-cap", [{ code: 1, text: "Error: a\n" }, { code: 2, text: "Error: b\n" }, { code: 3, text: "Error: c\n" }, { code: 4, text: "Error: d\n" }, TLA("2026-12-03T00:53:00.000Z"), TLA("2026-12-03T01:04:00.000Z")], { steps: 9 });
  check("restart: two identical deaths AT the cap (restarts 5 and 6) still go to the fixer, and no 7th start", capped.started === RESTART_CAP && capped.fixed.length === 1 && capped.night.restart_halt?.code === 13, `started ${capped.started}, fixed ${capped.fixed.length}`);
  // The default fixer: Chalant is told now (a file in the notifications folder), not at the 06:00 report.
  const dflt = await night("default-fixer", [TLA("a")], { realFixer: true, steps: 5 });
  const told = existsSync(dflt.o.notifyDir) ? readdirSync(dflt.o.notifyDir).filter((x) => /moderator-died-day-3/.test(x)) : [];
  check("restart: with no other fixer the supervisor writes a notification file at once, and the record says Chalant was told", told.length === 1 && dflt.night.restart_halt?.fix?.routed === "chalant" && /exit 13/.test(readFileSync(join(dflt.o.notifyDir, told[0]), "utf8")), JSON.stringify([told, dflt.night.restart_halt]));
  // Units
  check("restart: first error line: the error, warning or refusal, not the first line printed; times are masked", firstErrorLine("starting\n(node:1) Warning: x at 2026-12-03T00:09:11.123Z\nmore") === "(node:<pid>) Warning: x at <time>" && firstErrorLine("(node:123) W") === firstErrorLine("(node:98765) W") && firstErrorLine("Error: died, pid 12") === firstErrorLine("Error: died, pid 9934") && firstErrorLine("a\nb") === "a" && firstErrorLine("") === "");
  const mk = (code, text) => { const log = join(runs, `unit-${seq++}.log`); writeFileSync(log, text); writeFileSync(`${log}.exit`, String(code)); return { log, exit: `${log}.exit` }; };
  check("restart: deathOf reads the exit file and the log; exit 0, no file, or no paths is not a death", deathOf(mk(13, "Error: a\n"))?.code === 13 && deathOf(mk(0, "Error: a\n")) === null && deathOf({ log: join(runs, "none.log"), exit: join(runs, "none.log.exit") }) === null && deathOf({}) === null && deathOf(undefined) === null);
  check("restart: repeatedDeath needs two restarts with the same death", repeatedDeath([mk(13, "Error: a\n"), mk(13, "Error: a\n")])?.code === 13 && repeatedDeath([mk(13, "Error: a\n")]) === null && repeatedDeath([mk(13, "Error: a\n"), mk(1, "Error: a\n")]) === null && repeatedDeath([{}, mk(13, "Error: a\n")]) === null && repeatedDeath(undefined) === null);
});

// ---- 3. the night simulation's context is the Worker's ----------------------------------------------------------------------------------------------------------
await run("the night simulation's context has the keys of the Worker's night context (host.ts nightBoardStatements)", async () => {
  const hostSrc = readFileSync(join(ROOT, "src", "engine", "host.ts"), "utf8");
  /** The top-level keys of the object literal that opens right after `from` (`...book` is the spellbook's three). */
  const keysOf = (from) => {
    const parts = []; let depth = 0, cur = "";
    for (let k = from; k < hostSrc.length; k++) { const c = hostSrc[k]; if ("([{".includes(c)) depth++; if (")]}".includes(c)) { if (depth === 0) break; depth--; } if (c === "," && depth === 0) { parts.push(cur); cur = ""; } else cur += c; }
    return [...parts, cur].map((x) => x.trim()).filter((x) => x && x !== "...base").flatMap((x) => (x === "...book" ? ["firstFinders", "itemNames", "spells"] : [/^([A-Za-z]+)/.exec(x)[1]]));
  };
  const fn = hostSrc.indexOf("function nightBoardStatements(");
  const after = (needle) => hostSrc.indexOf(needle, fn) + needle.length;
  check("night keys: the anchors are in host.ts (the test would otherwise compare nothing)", fn > 0 && after("const base = {") > fn && after("const full = makeContext({") > fn);
  const real = [...new Set([...keysOf(after("const base = {")), ...keysOf(after("const full = makeContext({"))])].sort();
  const same = (list) => real.join() === [...list].sort().join();
  check("night keys: NIGHT_KEYS is the option keys of the night's `base` and `full` contexts in host.ts", same(NIGHT_KEYS), `host.ts: ${real.join()}\nNIGHT_KEYS: ${[...NIGHT_KEYS].sort().join()}`);
  check("night keys: a key left out of NIGHT_KEYS, or one the Worker does not have, is noticed", !same(NIGHT_KEYS.slice(1)) && !same(NIGHT_KEYS.filter((k) => k !== "visits")) && !same([...NIGHT_KEYS, "extra"]));
  const child = readFileSync(join(ROOT, "moderator", "night-sim-child.mjs"), "utf8");
  check("night keys: night-sim-child.mjs builds every context it hands a night rule through pick(NIGHT_KEYS), and nowhere else", /pick\(NIGHT_KEYS, o\)/.test(child) && (child.match(/makeContext\(/g) ?? []).length === 1 && (child.match(/\bnight\(\{/g) ?? []).length === 5);   // 5 since W26 (the placement asks): every one goes through pick(NIGHT_KEYS) in makeContext
});

await run("a night with two rounds that timed out in its second (src/lib/day.ts payAfterPoints): the report keeps what went live", async () => {
  const items = () => [{ id: "P3", applied: true, commit: "a" }, { id: "W1", applied: true, commit: "b", rules: [805] }, { id: "W2", applied: true, commit: "c", rules: [806] }];
  const one = settleItems(items(), [], "timed_out", [1]);
  check("two rounds: W1 (Done in round 1, listed as built) stays applied with its rules; W2 (round 2, never live) is not applied; P3 (enacted) stays applied",
    one[0].applied && one[1].applied && JSON.stringify(one[1].rules) === "[805]" && !one[2].applied && /timed out/.test(one[2].reason) && !one[2].rules, JSON.stringify(one));
  const none = settleItems(items(), [], "timed_out");
  check("two rounds: with no built list (an older site), every ticket of a timed-out night is not applied, as before", none[0].applied && !none[1].applied && !none[2].applied, JSON.stringify(none));
});

await run("a refused passed proposal is a bug: carried whatever the reason, and the report says what the second go did (Buster, 2026-12-08)", async () => {
  // 1. The carry takes every passed proposal still not applied, with any reason; CARRY_REASONS (the filter that left a refusal for Chalant to read) is gone.
  const g = scratch("refusal-carry");
  const reasons = ["it no longer makes sense (rule 107.3)", "its change went outside the rule it changes (rules/rulebook.test.ts changed beyond the lines for the rules this proposal changes)", "its code and tests couldn't be made to pass after 2 fixes", "it conflicts with rule 107, which prevails over it (rule 108.4)", "its change touched files the moderator may not change (src/x.js)"];
  const pend = { game: { day: 4 }, job: null, processed: [{ n: 3, status: "done" }], not_applied: reasons.map((reason, i) => ({ number: 81 + i, day: 3, reason })).concat([{ number: 70, day: 2, reason: "it no longer makes sense (rule 107.3)" }]) };
  const s = site(() => pend);
  const o = base(g, { fetchImpl: s.fetchImpl, carry: true, now: () => at("04:30") });
  mkdirSync(o.stateDir, { recursive: true });
  writeFileSync(join(o.stateDir, `${SLUG}.supervisor.json`), JSON.stringify({ nights: { 3: { started: new Date(at("00:00")).toISOString() } } }));
  await tick(o);
  check("refusal carry: every refusal of the night's ballot is carried, whatever its reason; an earlier ballot's that the night did not try is not", s.posts.length === 1 && s.posts[0].path === "carry" && String(s.posts[0].body.numbers) === "81,82,83,84,85" && readState(o).nights[3].carried?.join() === "P81,P82,P83,P84,P85", JSON.stringify(s.posts));
  check("refusal carry: the filter is gone (no CARRY_REASONS export to drift from the Worker's wording)", SUP.CARRY_REASONS === undefined);

  // 2. nightItems reads the night's refusal_retry lines; the last one per proposal wins.
  const lf = join(TMP, "refusal-night.jsonl"), L = (e) => JSON.stringify({ at: "2026-12-04T08:10:00.000Z", ...e }) + "\n";
  writeFileSync(lf, L({ event: "not_applied", number: 81, reason: "R1" }) + L({ event: "refusal_retry", number: 81, reason: "R1", landed: true, tries: 1 }) + L({ event: "applied", number: 81, commit: "abcdef1234567" })
    + L({ event: "not_applied", number: 82, reason: "R2" }) + L({ event: "not_applied", number: 82, reason: "R2b" }) + L({ event: "refusal_retry", number: 82, reason: "R2", landed: false, tries: 1, now_reason: "R2b" }));
  const nl = nightItems(lf, "2026-12-04T00:00:00.000Z");
  check("refusal report: nightItems lists each refusal the night retried, landed or not, with the item the log ends on", nl.refusals.length === 2 && nl.refusals[0].id === "P81" && nl.refusals[0].landed === true && nl.refusals[1].id === "P82" && nl.refusals[1].landed === false && nl.refusals[1].now_reason === "R2b" && nl.items.find((i) => i.id === "P81").applied === true && nl.items.find((i) => i.id === "P82").applied === false, JSON.stringify(nl));

  // 3. The report: a refusal the second go fixed is under Caught overnight (what was refused, that it landed), never under NOT applied; one that survived says carried and told at once.
  const rep = reportText("g", 14, { closed: "the day closed", carried: ["P82"], refusals: nl.refusals, verify: { live: true, items: [{ id: "P81", applied: true, commit: "abcdef1234567", rules: [] }, { id: "P82", applied: false, reason: "R2b", rules: [] }] } });
  check("refusal report: the landed refusal is in Caught overnight with its refusal and how it landed, and is not listed NOT applied", /## Caught overnight\n- the night's apply: P81 was refused \(R1\); the night tried it again with that as the problem and it landed \(abcdef123\)/.test(rep) && !/P81: NOT applied/.test(rep) && /- P81: applied/.test(rep) && !/Nothing failed/.test(rep), rep);
  check("refusal report: the refusal that survived is in Caught overnight as carried, with Chalant told when it happened", /P82 was refused \(R2\) and the second go did not land it: carried to tonight; Chalant was told when it happened/.test(rep) && /- P82: NOT applied \(R2b\)\. Carried to tonight/.test(rep), rep);
  check("refusal report: a report with neither says nothing failed", /Nothing failed/.test(reportText("g", 14, { closed: "the day closed", refusals: [], verify: { live: true, items: [{ id: "P81", applied: true, rules: [] }] } })));
});

console.log(`\nsupervisor: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
