// The CI time tiers (scripts/ci-tiers.mjs): packing stays under each tier's limit, changed files map to the right browser suites, an
// over-budget suite is demoted (never an error), the smoke cap holds, and the workflows' timeouts and shard lists match the tier table.
// Plain node, no Worker. Run: npm test.
import { readFileSync } from "node:fs";
import { BROWSER, CORE, DEADLINE_MARGIN_S, SMOKE_COUNT, TIERS, isBrowser, lpt, mapChanged, plan, readChain, readDurations } from "../scripts/ci-tiers.mjs";
import { summarize } from "../scripts/ci-daily-report.mjs";
import { blend } from "../scripts/ci-durations-update.mjs";
import { ROOT } from "./lib.mjs";

let pass = 0, fail = 0;
const check = (name, ok, detail = "") => {
  if (ok) { pass++; console.log(`  ok    ${name}`); }
  else { fail++; console.log(`  FAIL  ${name}${detail ? "  -> " + detail : ""}`); }
};

const chain = readChain(); const durations = readDurations();
const browserSuites = chain.filter(isBrowser);
const fake = (suites, setup = 100) => ({ meta: { setup_s: setup }, suites });

// 1. the real chain, real measured durations: every tier's predicted wall is under its limit, with the one-minute margin
for (const t of Object.keys(TIERS)) {
  const p = plan(t, { chain, durations });
  check(`${t}: predicted wall ${(p.wallS / 60).toFixed(1)} min is inside the ${TIERS[t].timeoutMin}-minute limit with a minute to spare`, p.wallS <= TIERS[t].timeoutMin * 60 - 60, String(p.wallS));
  check(`${t}: every shard's load fits the capacity`, p.shards.every((s) => s.load <= p.capacityS));
  check(`${t}: no suite is placed twice`, new Set(p.shards.flatMap((s) => s.suites)).size === p.picked.length);
}
// The real durations file is data that changes in its own PR (a slower measurement, a new suite at the 60 s default): it must never turn a PR red,
// so what it implies is reported, not asserted. Demotion is how a too-slow tier stays inside its limit.
for (const t of ["main", "daily"]) { const d = plan(t, { chain, durations }).demoted; if (d.length) console.log(`  note  ${t} tier demotes ${d.length} suite(s) at the current durations: ${d.map((x) => x.suite).join(", ")}`); }
check("the tier table's budgets leave the wall limit's margin, and the shard deadline leaves two minutes before the job timeout for the kill, the result upload and teardown", Object.values(TIERS).every((t) => t.budgetS <= t.timeoutMin * 60 - 60 && t.budgetS - DEADLINE_MARGIN_S + 120 <= t.timeoutMin * 60));

// 2. the packer: longest first into the lightest bin, deterministic
const bins = lpt(["a", "b", "c", "d"], 2, (s) => ({ a: 10, b: 9, c: 5, d: 4 })[s]);
check("lpt balances 10,9,5,4 into 14 and 14", bins.map((b) => b.load).sort().join() === "14,14", JSON.stringify(bins));

// 3. path mapping
const m = (paths, rt) => mapChanged(paths, chain, rt);
check("public/js/chat.js -> chat-browser", m(["public/js/chat.js"]).includes("tests/chat-browser.mjs"));
check("public/board.html -> chrome and structures-browser", ["tests/chrome.mjs", "tests/structures-browser.mjs"].every((s) => m(["public/board.html"]).includes(s)));
check("src/lib/art.ts -> art-browser", m(["src/lib/art.ts"]).includes("tests/art-browser.mjs"));
check("moderator/process-day.mjs -> the moderator tests", ["moderator/test.mjs", "moderator/schedule.test.mjs"].every((s) => m(["moderator/process-day.mjs"]).includes(s)));
check("a changed suite file maps to itself", m(["tests/lockin-browser.mjs"]).includes("tests/lockin-browser.mjs"));
check("a changed tests/browser-*.py maps to the suites that drive it", m(["tests/browser-art.py"], (f) => (f === "tests/art-browser.mjs" ? "run browser-art.py" : "")).join() === "tests/art-browser.mjs");
check("an unrelated path (docs) maps to nothing", m(["docs/x.md", "README.md"]).length === 0);

// 4. the PR tier: a critical subset (core + mapped + SMOKE_COUNT smoke), the rest left to main and daily
// exact-inclusion assertions use fixed synthetic durations (every suite 5 s): with the real file a slower suite is correctly demoted, which must never fail a PR
const even = fake(Object.fromEntries(chain.map((x) => [x, 5])), 45);
const none = plan("pr", { chain, durations: even, changed: ["README.md"] });
const browsersIn = (p) => p.picked.filter(isBrowser);
check(`pr with no mapped change runs exactly ${SMOKE_COUNT} smoke browser suites`, browsersIn(none).length === SMOKE_COUNT && browsersIn(none).join() === BROWSER.slice(0, SMOKE_COUNT).join(), browsersIn(none).join());
check("pr with no mapped change runs exactly the core suites plus the smoke ones", none.picked.length === CORE.filter((s) => chain.includes(s)).length + SMOKE_COUNT && CORE.filter((s) => chain.includes(s)).every((s) => none.picked.includes(s)), String(none.picked.length));
check("pr leaves the other suites to main and daily", none.notSelected.includes("tests/art.mjs") && none.notSelected.includes("tests/art-browser.mjs") && !none.picked.includes("tests/art.mjs"));
const chatChange = plan("pr", { chain, durations: even, changed: ["public/js/chat.js"] });
const mapped = m(["public/js/chat.js"]);
check("pr runs the mapped browser suites", mapped.every((s) => chatChange.picked.includes(s)));
check("a changed src/lib/<name> runs tests/<name>.mjs and tests/<name>-browser.mjs", ["tests/notes.mjs", "tests/notes-browser.mjs"].every((s) => m(["src/lib/notes.ts"]).includes(s) || !chain.includes(s)) && m(["src/lib/votes.js"]).includes("tests/votes.mjs"));
check("a changed src/routes/api-<name>.ts runs tests/<name>.mjs", m(["src/routes/api-notes.ts"]).includes("tests/notes.mjs"));
// the PR set stays small: on synthetic durations it is a minority of the suites (real durations are only printed: a slower suite must never turn a PR red)
check("the critical PR set is under half of all suites", none.picked.length * 2 < chain.length, `${none.picked.length} of ${chain.length}`);
console.log(`  info  critical PR set on real durations: predicted wall ${plan("pr", { chain, changed: ["README.md"] }).wallS}s`);
const bchain = [CORE[0], "tests/chrome.mjs", "tests/chat-browser.mjs", "tests/structures-browser.mjs", "tests/tiles-browser.mjs", "tests/death-browser.mjs", "tests/enter-browser.mjs", "tests/inside-browser.mjs", "tests/eras-browser.mjs", "tests/art-browser.mjs"];
const bfull = plan("pr", { chain: bchain, durations: fake(Object.fromEntries(bchain.map((s) => [s, 400])), 100), changed: ["src/lib/art.ts"] });
check("pr: a mapped browser suite is placed ahead of the smoke ones, and unmapped browser suites are not run", bfull.picked.indexOf("tests/art-browser.mjs") >= 0 && bfull.picked.indexOf("tests/art-browser.mjs") < bfull.picked.indexOf("tests/chrome.mjs") && !bfull.picked.includes("tests/eras-browser.mjs") && bfull.notSelected.includes("tests/eras-browser.mjs"), JSON.stringify(bfull.picked));
const wide = plan("pr", { chain, durations: even, changed: ["src/engine/x.js", "public/board.html", "public/js/chat.js", "public/js/board.js", "src/routes/a.ts"] });
check("a wide change still packs inside the limit", wide.wallS <= TIERS.pr.timeoutMin * 60 - 60);

// 5. demotion: too slow is a placement decision, never an error, and the lowest priority goes first
const synthChain = [...CORE.slice(0, 3), "tests/start.mjs", "tests/votes.mjs", "tests/chrome.mjs", "tests/chat-browser.mjs", "tests/art-browser.mjs"];
const slow = fake({ [CORE[0]]: 100, [CORE[1]]: 100, [CORE[2]]: 100, "tests/start.mjs": 100, "tests/votes.mjs": 100, "tests/chrome.mjs": 100, "tests/chat-browser.mjs": 100, "tests/art-browser.mjs": 100 });
const tight = plan("pr", { chain: synthChain, durations: slow, changed: ["src/lib/art.ts"] });
// pr: 8 shards x (540 - 100) = 440s each, eight 100s suites fit. main: 8 x (840 - 100) = 740s, so at 400s each only one per shard fits and with nine suites the lowest-priority one must go
const overChain = [...synthChain, "tests/structures-browser.mjs"];
const huge = fake(Object.fromEntries(overChain.map((s) => [s, 400])), 100);
const over = plan("main", { chain: overChain, durations: huge, changed: [] }); // main orders every suite, so it is where a demotion shows
check("eight 100s suites fit in the PR tier", tight.demoted.length === 0 && tight.wallS <= TIERS.pr.budgetS);
check("a suite longer than the shard capacity is demoted, with a reason, and does not throw", plan("pr", { chain: ["tests/engine.mjs"], durations: fake({ "tests/engine.mjs": 9999 }), changed: [] }).demoted[0]?.reason.includes("alone"));
check("when the suites no longer fit, the lowest-priority one is demoted and the core suites stay", over.picked.length === TIERS.main.shards && over.demoted.map((d) => d.suite).join() === "tests/art-browser.mjs" && CORE.slice(0, 3).every((c) => over.picked.includes(c)), JSON.stringify(over.demoted));
check("the over-budget plan still fits the wall budget", over.wallS <= TIERS.main.budgetS);
check("a demotion prints a warning", over.warnings.some((w) => w.includes("demoted")));
check("an unmeasured suite is planned at the default and warned about", plan("daily", { chain: ["tests/start.mjs"], durations: fake({}), changed: [] }).warnings.some((w) => w.includes("no measured duration")));

// 6. the daily verdict and the duration blend
const green = summarize([0, 1, 2, 3].map((shard) => ({ shard, passed: ["a"], failed: [], demoted: [] })));
check("daily: four clean shards are green", !green.red && green.passed === 4);
const red = summarize([{ shard: 0, passed: [], failed: ["tests/x.mjs"], demoted: [] }, { shard: 1, passed: [], failed: [], demoted: [] }, { shard: 3, passed: [], failed: [], demoted: [] }]);
check("daily: a failed suite is red and named", red.red && red.failed[0].suite === "tests/x.mjs");
check("daily: a shard with no result is red", red.missing.join() === "2");
const tooSlow = summarize([0, 1, 2, 3].map((shard) => ({ shard, passed: ["a"], failed: [], demoted: ["tests/huge.mjs"], planDemoted: ["tests/huge.mjs"] })));
check("daily: a suite too slow even for the daily tier is red (it would run nowhere)", tooSlow.red && tooSlow.unrun.join() === "tests/huge.mjs");
const b = blend({ meta: {}, suites: { x: 100, y: 10 } }, [{ seconds: { x: 60 } }, { seconds: { x: 60, z: 5 } }], 0.5, "2026-01-01");
check("blend moves a measured suite halfway to the new time and keeps the rest", b.suites.x === 80 && b.suites.y === 10 && b.suites.z === 5 && b.meta.measured === "2026-01-01");

// 7. the workflows carry the tier table's limits
const test = readFileSync(ROOT + "/.github/workflows/test.yml", "utf8"); const daily = readFileSync(ROOT + "/.github/workflows/daily.yml", "utf8");
const list = (n) => JSON.stringify([...Array(n).keys()]);
check("test.yml: PR shards are the tier's list and timeout, main's too", test.includes(`'${list(TIERS.pr.shards)}' || '${list(TIERS.main.shards)}'`) && test.includes(`'pull_request' && ${TIERS.pr.timeoutMin} || ${TIERS.main.timeoutMin}`));
check("test.yml: the fast job is held to the PR limit", new RegExp(`fast:[\\s\\S]*?timeout-minutes: ${TIERS.pr.timeoutMin}\\b`).test(test));
check("daily.yml: shards and the 75-minute timeout match the tier", daily.includes(`shard: ${list(TIERS.daily.shards)}`) && daily.includes(`timeout-minutes: ${TIERS.daily.timeoutMin}`));
check("no job in either workflow has a timeout over 75 minutes", [...(test + daily).matchAll(/timeout-minutes: (\d+)/g)].every((x) => Number(x[1]) <= 75));
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
