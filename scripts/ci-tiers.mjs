// CI time tiers (Buster, 2026-12-01, HARD RULE): a push to a PR may take 10 minutes, a merge to main 15, the daily full run 75.
// "Too slow" is a placement decision, not a bug to fix on the PR: this script computes, from each suite's MEASURED duration
// (scripts/ci-durations.json), which suites a tier runs and how they split across machines, and demotes (drops from the tier, so the
// daily run still covers it) whatever does not fit. Nothing here is hand-picked per run; the only hand-kept data are the priority
// order and the path -> browser-suite map below.
//   node scripts/ci-tiers.mjs <pr|main|daily> [--changed-from <git ref> | --changed a,b,c] [--json]
import { readFileSync, existsSync } from "node:fs";
import { execFileSync } from "node:child_process";

export const ROOT = new URL("..", import.meta.url).pathname;

// budgetS = the tier's wall limit minus a margin (pr 10 -> 9 min, main 15 -> 14, daily 75 -> 70); shards = machines; timeoutMin = the
// workflow job's `timeout-minutes` (tests/ci-tiers.mjs reads the workflows and fails if they drift from this table).
export const TIERS = {
  pr: { budgetS: 9 * 60, shards: 8, timeoutMin: 10 },
  main: { budgetS: 14 * 60, shards: 8, timeoutMin: 15 },
  daily: { budgetS: 70 * 60, shards: 4, timeoutMin: 75 },
};
// A shard stops starting suites this long before the tier's budget: the job's clock starts before the first step (container pull), and the
// kill, the result upload and the job teardown come after the deadline. budgetS already sits a minute under the workflow timeout.
export const DEADLINE_MARGIN_S = 60;
export const DEFAULT_SUITE_S = 60; // a suite nobody has measured yet
export const DEFAULT_SETUP_S = 120; // checkout + npm ci + container pull, before the first suite
const MIN_SUITE_S = 1;

// Highest priority first. CORE always runs first on every tier: the engine, the server's rule claims, the draft/rule checks and the end-to-end
// game. REST is the other non-browser suites, most to least valuable. BROWSER is ordered by how much of the product a suite covers.
export const CORE = ["scripts/check-rule-claims.mjs", "scripts/check-test-scratch.mjs", "tests/scratch-test.mjs", "scripts/check-ticket-states.mjs", "scripts/lint-copy.mjs", "tests/lint-copy.mjs", "tests/design.mjs", "tests/engine.mjs", "tests/ci-tiers.mjs",
  "tests/capabilities.mjs", "tests/rule-check.mjs", "tests/draft-check.mjs", "tests/draft-shape.mjs", "tests/draft-turn.mjs", "tests/rule-numbers.mjs",
  "tests/rule-numbers-worker.mjs", "tests/gremlin-rules.mjs", "tests/local-d1.mjs", "tests/e2e.mjs", "tests/board.mjs"];
export const REST = ["tests/day.mjs", "tests/night-sequence.mjs", "tests/night-isolation.mjs", "tests/night-hold.mjs", "tests/death.mjs", "tests/move.mjs", "tests/structures.mjs", "tests/tiles.mjs", "tests/departures.mjs",
  "tests/start.mjs", "tests/proposals.mjs", "tests/proposals-per-day.mjs", "tests/votes.mjs", "tests/moderator.mjs", "tests/builder.mjs", "tests/night-loop.mjs", "tests/night-end.mjs", "tests/carry.mjs", "tests/landed.mjs", "tests/replay-board.mjs", "tests/replay-action.mjs",
  "tests/actions.mjs", "tests/chat.mjs", "tests/gremlin.mjs", "tests/gremlin-general.mjs", "tests/threads.mjs", "tests/entries.mjs", "tests/open-work.mjs",
  "tests/workshop.mjs", "tests/ticket-hold.mjs", "tests/notes.mjs", "tests/post-note.mjs", "tests/yours.mjs", "tests/history.mjs", "tests/history-ruling-only.mjs", "tests/eras.mjs",
  "tests/catalog.mjs", "tests/item-grants.mjs", "tests/retile.mjs", "tests/join-day.mjs", "tests/spellbook.mjs", "tests/spellbook-server.mjs", "tests/spellbook-migration.mjs", "tests/catalog-art-scale-migration.mjs", "tests/resize-structure.mjs", "tests/give-item.mjs", "tests/creature-items.mjs", "tests/strike.mjs", "tests/player-strike.mjs", "tests/use-item.mjs", "tests/panels.mjs", "tests/avatar-marks.mjs", "tests/structure-remove.mjs", "tests/structure-variant.mjs", "tests/structure-variant-migration.mjs", "tests/structure-action.mjs", "tests/heal-today-under.mjs", "tests/private-card-visits.mjs", "tests/newsletter.mjs", "tests/newsletter-migration.mjs", "tests/newsletter-note-migration.mjs", "tests/email-unsubscribe.mjs", "tests/email-opt-out-migration.mjs", "tests/tile-hills-step-guard.mjs", "tests/tile-hills-migration.mjs", "tests/inventory-bar.mjs", "tests/item-order.mjs", "tests/item-order-migration.mjs",
  "tests/inside.mjs", "tests/art.mjs", "tests/art-color.mjs", "tests/catalog-art.mjs", "tests/art-cuts.mjs", "tests/art-addr.mjs", "tests/structure-fit.mjs", "tests/board-depth.mjs", "tests/avatar-marks-draw.mjs", "tests/size-class.mjs", "tests/cutout.mjs", "tests/rule-history.mjs", "tests/keep-newest.mjs", "tests/art-sweep.mjs",
  "tests/chat-bar.mjs", "moderator/test.mjs", "moderator/test-filter.test.mjs", "moderator/schedule.test.mjs", "moderator/sync-checkout.test.mjs", "moderator/escalations.test.mjs", "moderator/supervisor.test.mjs",
  "tests/workshop-migration.mjs", "tests/eras-migration.mjs", "tests/actions-migration.mjs", "tests/notes-migration.mjs", "tests/one-gremlin-migration.mjs",
  "tests/uses-migration.mjs", "tests/quality/harness.test.mjs"];
export const BROWSER = ["tests/chrome.mjs", "tests/chat-browser.mjs", "tests/structures-browser.mjs", "tests/tiles-browser.mjs", "tests/death-browser.mjs",
  "tests/enter-browser.mjs", "tests/inside-browser.mjs", "tests/eras-browser.mjs", "tests/workshop-browser.mjs", "tests/ticket-made-browser.mjs", "tests/propose-bar-browser.mjs",
  "tests/creature-card-browser.mjs", "tests/notes-browser.mjs", "tests/yours-browser.mjs", "tests/history-browser.mjs", "tests/quiet-browser.mjs", "tests/lockin-browser.mjs",
  "tests/check-browser.mjs", "tests/threads-browser.mjs", "tests/chat-scroll-browser.mjs", "tests/rule-history-browser.mjs", "tests/give-item-browser.mjs", "tests/spellbook-browser.mjs", "tests/creature-items-browser.mjs", "tests/strike-browser.mjs", "tests/strike-player-browser.mjs", "tests/use-item-browser.mjs", "tests/panels-browser.mjs", "tests/avatar-marks-browser.mjs", "tests/structure-action-browser.mjs", "tests/inventory-bar-browser.mjs",
  "tests/ticket-hold-browser.mjs", "tests/newsletter-browser.mjs", "tests/square-card-browser.mjs", "tests/notifications-browser.mjs", "tests/art-browser.mjs", "tests/cut-views-browser.mjs", "tests/art-preview.mjs", "tests/stale-tab.mjs"];
// The PR tier is a critical SUBSET, kept small on purpose (Buster, 2026-12-02: "the key is speed of iteration, not running as many tests as we
// can"): CORE, the suites the changed files map to, and SMOKE_COUNT smoke browser suites (the top of BROWSER). Everything else runs on main and daily.
export const SMOKE_COUNT = 2;
export const isBrowser = (s) => BROWSER.includes(s) || /-browser\.mjs$/.test(s);

// Changed path -> the browser suites to run on a PR that touches it. First regex of each row that matches adds its suites (rows add up).
const B = (...n) => n.map((x) => `tests/${x}.mjs`);
export const PATH_MAP = [
  [/^public\/board\.html$/, B("chrome", "structures-browser", "tiles-browser", "enter-browser", "death-browser", "square-card-browser", "use-item-browser", "panels-browser", "structure-action-browser", "quiet-browser", "avatar-marks-browser", "inventory-bar-browser")],
  [/^public\/js\/(board|depth)\.js$/, B("chrome", "tiles-browser", "structures-browser", "death-browser", "creature-card-browser", "square-card-browser")],
  [/^public\/js\/(chat|busy)\.js$/, B("chat-browser", "chat-scroll-browser", "threads-browser")],
  [/^public\/js\/inside\.js$/, B("inside-browser", "enter-browser")],
  [/^public\/js\/notes\.js$/, B("notes-browser", "quiet-browser")],
  [/^public\/js\/history\.js$/, B("history-browser", "quiet-browser")],
  [/^public\/js\/newsletter\.js$/, B("newsletter-browser", "quiet-browser")],
  [/^src\/lib\/history-day\.ts$/, ["tests/history.mjs", "tests/newsletter.mjs"]],
  [/^src\/lib\/day\.ts$/, ["tests/newsletter.mjs"]],
  [/^src\/lib\/(newsletter|newsletter-notes)\.(js|ts)$/, ["tests/newsletter.mjs"]],
  [/^src\/routes\/api-(history|newsletter|notes)\.ts$/, ["tests/history.mjs", "tests/newsletter.mjs", "tests/notes.mjs"]],
  [/^migrations\/0040_newsletter_note\.sql$/, ["tests/newsletter-note-migration.mjs", "tests/newsletter.mjs"]],
  [/^src\/engine\/capabilities\/newsletter\.js$/, ["tests/newsletter.mjs"]],
  [/^src\/engine\/capabilities\/avatar-marks\.js$/, ["tests/avatar-marks.mjs"]],
  [/^public\/js\/(board|pieces|people)\.js$/, ["tests/avatar-marks-draw.mjs"]],
  [/^public\/js\/board\.js$/, B("avatar-marks-browser")],
  [/^src\/routes\/api-board\.ts$/, ["tests/avatar-marks.mjs"]],
  [/^src\/engine\/capabilities\/(site-panels|era)\.js$/, ["tests/panels.mjs"]],
  [/^src\/routes\/api-panels\.ts$/, ["tests/panels.mjs"]],
  [/^public\/js\/panels\.js$/, B("panels-browser", "inventory-bar-browser", "quiet-browser")],
  [/^public\/js\/inventory-bar\.js$/, B("inventory-bar-browser", "quiet-browser")],
  [/^public\/js\/inventory-order\.js$/, ["tests/inventory-bar.mjs", ...B("inventory-bar-browser")]],
  [/^src\/routes\/api-item-order\.ts$/, ["tests/item-order.mjs"]],
  [/^migrations\/0043_item_order\.sql$/, ["tests/item-order-migration.mjs", "tests/item-order.mjs"]],
  [/^public\/js\/yours\.js$/, B("yours-browser", "spellbook-browser", "quiet-browser")],
  [/^public\/js\/item-powers\.js$/, B("spellbook-browser", "workshop-browser")],
  [/^public\/js\/workshop\.js$/, B("workshop-browser", "ticket-made-browser", "ticket-hold-browser", "spellbook-browser", "quiet-browser")],
  [/^(src\/lib\/entries\.js|src\/routes\/api-tickets\.ts|tests\/fixtures\/(w28-ticket\.json|games\/madeby\/.*))$/, B("ticket-made-browser")],
  [/^public\/js\/(propose|ballot)\.js$/, B("propose-bar-browser", "lockin-browser")],
  [/^public\/js\/(cutout|art-addr|floor-ellipse)\.js$/, B("art-browser", "cut-views-browser")],
  [/^(public\/js\/size-class\.js|scripts\/art-preview(\.mjs|\.py|\/.*))$/, B("art-preview", "structures-browser")],
  [/^public\/js\/(people|pieces|pieces-data|cards)\.js$/, B("creature-card-browser", "give-item-browser", "creature-items-browser", "strike-browser", "strike-player-browser", "structure-action-browser", "use-item-browser", "avatar-marks-browser", "structures-browser", "square-card-browser")],
  [/^public\/js\/commission\.js$/, B("check-browser")],
  [/^public\/js\/(rulebook|rulings)\.js$/, B("eras-browser", "history-browser", "rule-history-browser")],
  [/rule-history|rules-history/, B("rule-history-browser")],
  [/^tests\/browser_launch\.py$/, B("quiet-browser", "chrome")],   // the one place every browser suite starts Chromium, and where the request counter lives
  [/^public\/js\/landing\.js$/, B("chrome")],
  [/^public\/[^/]+\.css$/, B("chrome", "tiles-browser", "ticket-made-browser")],
  [/^src\/lib\/(art|cut)[^/]*$/, B("art-browser", "cut-views-browser")],
  [/^src\/lib\/(chat|gremlin[^/]*|thread)\.(js|ts)$/, B("chat-browser", "threads-browser")],
  [/^src\/lib\/(items|creature-items|pieces|spellbook)\.(ts|json)$/, B("give-item-browser", "creature-items-browser", "strike-browser", "strike-player-browser", "use-item-browser", "spellbook-browser")],
  [/^src\/lib\/eras\.ts$/, B("eras-browser")],
  [/^src\/lib\/notify\.ts$/, B("notifications-browser")],
  [/^src\/lib\/(build|builds|board|board-rules|geometry)[^/]*$/, B("structures-browser", "tiles-browser", "chrome")],
  [/^src\/engine\//, B("death-browser", "structures-browser", "tiles-browser")],
  [/^src\/routes\//, B("chrome", "notifications-browser")],
  [/^moderator\//, ["moderator/test.mjs", "moderator/test-filter.test.mjs", "moderator/schedule.test.mjs", "moderator/sync-checkout.test.mjs", "moderator/escalations.test.mjs", "moderator/supervisor.test.mjs"]],
  [/^(tests\/lib\.mjs|package(-lock)?\.json)$/, B("chrome", "chat-browser", "structures-browser", "workshop-browser")],
];

export function readChain(root = ROOT) {
  const pkg = JSON.parse(readFileSync(root + "package.json", "utf8"));
  return pkg.scripts.test.split("&&").map((s) => s.trim()).filter(Boolean).map((c) => c.replace(/^node\s+/, ""));
}
export function readDurations(root = ROOT) {
  const f = root + "scripts/ci-durations.json";
  return existsSync(f) ? JSON.parse(readFileSync(f, "utf8")) : { meta: {}, suites: {} };
}

// The suites a set of changed paths maps to: the PATH_MAP rows, a changed suite file itself, the suites that drive a changed tests/browser-*.py, and
// by name, src/lib/<name>.* or src/routes/api-<name>.ts -> tests/<name>.mjs and tests/<name>-browser.mjs when those suites exist.
export function mapChanged(changed, suites, readText = (f) => { try { return readFileSync(ROOT + f, "utf8"); } catch { return ""; } }) {
  const out = new Set();
  for (const p of changed) {
    for (const [re, list] of PATH_MAP) if (re.test(p)) for (const s of list) out.add(s);
    if (suites.includes(p)) out.add(p);
    const named = p.match(/^src\/lib\/([^/]+?)\.(?:js|ts|json)$/) || p.match(/^src\/routes\/api-([^/]+?)\.ts$/);
    if (named) for (const s of [`tests/${named[1]}.mjs`, `tests/${named[1]}-browser.mjs`]) out.add(s);
    const py = p.match(/^tests\/(browser-[^/]+\.py)$/);
    if (py) for (const s of suites) if (readText(s).includes(py[1])) out.add(s);
  }
  return [...out].filter((s) => suites.includes(s));
}

// Longest first into the lightest shard (deterministic: ties keep input order). Returns the shard loads and contents.
export function lpt(items, n, dur) {
  const bins = Array.from({ length: n }, () => ({ load: 0, suites: [] }));
  const sorted = items.map((s, i) => [s, i]).sort((a, b) => dur(b[0]) - dur(a[0]) || a[1] - b[1]).map((x) => x[0]);
  for (const s of sorted) { const b = bins.reduce((m, x) => (x.load < m.load ? x : m), bins[0]); b.load += dur(s); b.suites.push(s); }
  return bins;
}

// plan: pick the suites a tier runs, in priority order, keeping each one only if the whole set still packs under the tier's capacity.
// Anything that does not fit is demoted (listed with its reason); it still runs in the daily tier. Never throws on "too slow".
export function plan(tier, { chain = readChain(), durations = readDurations(), changed = [], readText } = {}) {
  const T = TIERS[tier]; if (!T) throw new Error(`unknown tier ${tier}`);
  const setupS = durations.meta?.setup_s ?? DEFAULT_SETUP_S;
  const capacityS = T.budgetS - setupS;
  const measured = durations.suites || {};
  const warnings = [];
  const dur = (s) => Math.max(MIN_SUITE_S, measured[s] ?? DEFAULT_SUITE_S);
  const unmeasured = chain.filter((s) => measured[s] === undefined);
  if (unmeasured.length) warnings.push(`${unmeasured.length} suite(s) have no measured duration (planned at ${DEFAULT_SUITE_S}s): ${unmeasured.slice(0, 5).join(", ")}${unmeasured.length > 5 ? ", ..." : ""}`);
  const known = new Set([...CORE, ...REST, ...BROWSER]);
  const unlisted = chain.filter((s) => !known.has(s));
  if (unlisted.length) warnings.push(`not in the priority table (ordered last): ${unlisted.join(", ")}; add them to scripts/ci-tiers.mjs`);
  const rank = (s) => { const i = [...CORE, ...REST, ...BROWSER].indexOf(s); return i < 0 ? 1e6 + chain.indexOf(s) : i; };
  const inChain = (list) => list.filter((s) => chain.includes(s));
  const core = inChain(CORE);
  const nonBrowser = chain.filter((s) => !isBrowser(s)).sort((a, b) => rank(a) - rank(b));
  const browsers = chain.filter(isBrowser).sort((a, b) => rank(a) - rank(b));
  let order, notSelected = [];
  if (tier === "pr") {
    const mapped = mapChanged(changed, chain, readText).sort((a, b) => rank(a) - rank(b));
    const smoke = inChain(BROWSER).filter((s) => !mapped.includes(s)).slice(0, SMOKE_COUNT);
    order = [...new Set([...core, ...mapped, ...smoke])];
    notSelected = [...nonBrowser, ...browsers].filter((s) => !order.includes(s));
  } else order = [...new Set([...core, ...nonBrowser, ...browsers])];

  const picked = []; const demoted = [];
  for (const s of order) {
    if (dur(s) > capacityS) { demoted.push({ suite: s, seconds: dur(s), reason: `${dur(s)}s alone is over the ${tier} capacity of ${capacityS}s` }); continue; }
    const trial = lpt([...picked, s], T.shards, dur);
    if (Math.max(...trial.map((b) => b.load)) > capacityS) { demoted.push({ suite: s, seconds: dur(s), reason: `does not fit in ${T.shards} shards of ${capacityS}s` }); continue; }
    picked.push(s);
  }
  const bins = lpt(picked, T.shards, dur);
  // Inside a shard, run in priority order, so a shard cut short by its deadline loses the lowest-priority suite first.
  const shards = bins.map((b) => ({ load: Math.round(b.load), suites: b.suites.sort((a, c) => rank(a) - rank(c)) }));
  const wallS = Math.round(setupS + Math.max(...shards.map((s) => s.load)));
  if (demoted.length) warnings.push(`${tier} tier demoted ${demoted.length} suite(s) to the daily run: ${demoted.map((d) => `${d.suite} (${d.reason})`).join("; ")}`);
  return { tier, budgetS: T.budgetS, setupS, capacityS, wallS, shards, picked, demoted, notSelected, warnings, durations: Object.fromEntries(picked.map((s) => [s, dur(s)])) };
}

// The paths a PR changes, or [] with a warning when git cannot say (no history in the checkout, no git): the plan then runs its
// non-browser suites and the smoke browsers, which is a smaller PR run and never a red one.
export function changedFiles(ref, root = ROOT) {
  try { return execFileSync("git", ["diff", "--name-only", ref, "HEAD"], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).split("\n").filter(Boolean); }
  catch (e) { console.log(`::warning::could not list the changed files against ${ref} (${String(e.stderr || e.message).trim().split("\n")[0]}); no browser suite is mapped, only the smoke ones run`); return []; }
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) {
  const a = process.argv.slice(2); const tier = a[0];
  const val = (f) => { const i = a.indexOf(f); return i >= 0 ? a[i + 1] : undefined; };
  if (!TIERS[tier]) { console.error("usage: ci-tiers.mjs <pr|main|daily> [--changed-from <ref> | --changed a,b] [--json]"); process.exit(2); }
  const changed = val("--changed") ? val("--changed").split(",") : val("--changed-from") ? changedFiles(val("--changed-from")) : [];
  const p = plan(tier, { changed });
  if (a.includes("--json")) console.log(JSON.stringify(p, null, 1));
  else {
    console.log(`${tier}: ${p.picked.length} suites, ${p.shards.length} shards, predicted wall ${(p.wallS / 60).toFixed(1)} min (setup ${p.setupS}s + slowest shard; limit ${TIERS[tier].timeoutMin} min, planned to ${(p.budgetS / 60)} min)`);
    p.shards.forEach((s, i) => console.log(`  shard ${i}: ${s.load}s  ${s.suites.length} suites`));
    for (const w of p.warnings) console.log(`WARNING ${w}`);
  }
}
