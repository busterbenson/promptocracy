// Every rule's History, generated from the game repo's git log (src/lib/rule-history.js, scripts/rule-history.mjs): no server, no network, no model.
// Fixture git repos are built in a temp folder: a starter, a proposal (Proposal: trailer, "(day N, 3-0)"), a ticket (Ticket: trailer), an operator's
// commit (no trailer), a clause added, a text changed, a repeal, a move, a revert. Then the bundler's currency check (fails when RULES.md changed and
// the file did not, passes once it is regenerated), the moderator's regeneration in the night's commit flow, and the guard that no store is under ~/chalantbot.
// Run: node tests/rule-history.mjs
import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readFileSync, realpathSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { scratchDir } from "./scratch.mjs";
import { homedir, tmpdir } from "node:os";
import { join, sep } from "node:path";
import { ROOT } from "./lib.mjs";
import { buildHistory, currencyProblem, dayOf, parseBook, readHistory, serializeHistory, similarity, sourceOf } from "../src/lib/rule-history.js";
import { checkRuleHistory, generateRuleHistory, summarizeHistory } from "../scripts/rule-history.mjs";
import { BundleError, bundleGames } from "../scripts/bundle-games.mjs";
import { commitRuleHistory } from "../moderator/process-day.mjs";

let pass = 0, fail = 0;
const check = (name, ok, detail = "") => { if (ok) { pass++; console.log(`  ok    ${name}`); } else { fail++; console.log(`  FAIL  ${name}${detail ? "  -> " + detail : ""}`); } };
const J = JSON.stringify;
const work = scratchDir("rule-history-test-");
check("guard: the test's folders are not under ~/chalantbot (a test write there would reach Buster as real data)", !work.startsWith(join(realpathSync(homedir()), "chalantbot")));

const git = (cwd, ...a) => execFileSync("git", ["-c", "user.name=Chalant (moderator)", "-c", "user.email=m@example.test", "-c", "commit.gpgsign=false", "-c", "tag.gpgsign=false", ...a], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
let seq = 0;
// A game repo with commits we choose. commit(rulesText, message) writes RULES.md and commits it.
function repo(extra = (d) => {}) {
  const dir = join(work, `game-${seq++}`);
  mkdirSync(dir, { recursive: true });
  git(dir, "init", "-q", "-b", "main");
  extra(dir);
  return {
    dir,
    commit(text, message, files = {}) { writeFileSync(join(dir, "RULES.md"), text); for (const [f, t] of Object.entries(files)) { mkdirSync(join(dir, f, ".."), { recursive: true }); writeFileSync(join(dir, f), t); } git(dir, "add", "-A"); git(dir, "commit", "-q", "--allow-empty", "-m", message); return git(dir, "rev-parse", "HEAD").trim(); },
    tag: (t) => git(dir, "tag", t),
  };
}

const RULES = (parts) => `# Rules\n\n## 100. Core rules\n\n${parts.join("\n\n")}\n`;
const R101 = "### 101 Follow the rules [u]\n**101.1** Every player must follow the rules.";
const R102 = "### 102 Players [u]\n**102.1** The players are the people who joined.";
const R401 = (c = ["A player whose proposal passes gets 10 points."]) => `### 401 Points [m]\n${c.map((t, i) => `**401.${i + 1}** ${t}`).join("\n\n")}`;

// ---- the generator, on a repo with every kind of change ------------------------------------------------------------------
console.log("the generator");
const g = repo();
g.commit(RULES([R101, R102, R401()]), "Starter rules");
g.tag("day-0");
g.commit(RULES([R101, R102, R401(["A player whose proposal passes gets 15 points."])]), "P3: Edit clause 401.1 (Points) to read: (day 2, 3-0)\n\nProposal: P3");
g.tag("day-2");
g.commit(RULES([R101, R102, R401(["A player whose proposal passes gets 15 points."]), "### 706 Pancake [m]\n**706.1** Pancake is a Bengal cat."]), "W4: Pancake the Bengal cat (day 3, commission)\n\nMade: C1\nTicket: W4");
g.tag("day-3");
g.commit(RULES([R101, R102.replace("people who joined", "people who have joined the game"), R401(["A player whose proposal passes gets 15 points."]), "### 706 Pancake [m]\n**706.1** Pancake is a Bengal cat."]), "102.1: say \"joined the game\" (Chalant's change, platform #9)\n\nWhy: it reads better.");
g.commit(RULES([R101, R102.replace("people who joined", "people who have joined the game"), R401(["A player whose proposal passes gets 15 points.", "A player's points are never below 0."]), "### 706 Pancake [m]\n**706.1** Pancake is a Bengal cat."]), "P5: Add a clause to rule 401 (Points): (day 4, 2-0)\n\nProposal: P5");
g.tag("day-4");
const revert = g.commit(RULES([R101, R102.replace("people who joined", "people who have joined the game"), R401(["A player whose proposal passes gets 15 points."]), "### 706 Pancake [m]\n**706.1** Pancake is a Bengal cat."]), "Revert P5: not applied (day 4)\n\nReverts-Proposal: P5");
g.commit(RULES([R101, R401(["A player whose proposal passes gets 15 points."]), "### 706 Pancake [m]\n**706.1** Pancake is a Bengal cat."]), "P6: Repeal rule 102 (Players): (day 5, 3-0)\n\nProposal: P6");
// a move: 706 becomes 707 with the same clause (and the citation in 401 follows), the way a renumbering reads
g.commit(RULES([R101, R401(["A player whose proposal passes gets 15 points."]), "### 707 Pancake [m]\n**707.1** Pancake is a Bengal cat."]), "707: Pancake moves to 707 (operator renumber)");
// a commit that touches RULES.md and changes no rule (blank lines)
g.commit(RULES([R101, R401(["A player whose proposal passes gets 15 points."]), "### 707 Pancake [m]\n\n**707.1** Pancake is a Bengal cat.\n"]), "RULES.md: spacing only");
const gen = generateRuleHistory(g.dir).doc;
const h = gen.rules;
const kinds = (n) => h[n].map((e) => `${e.rev}:${e.kind}:${e.source}:${e.n ?? "-"}:${e.day}`).reverse();   // oldest first
check("rule 401: the starter, P3 (text changed), P5 (clause added) and its revert, each its own rev with source, item and day", J(kinds("401")) === J(["1:added:starter:-:0", "2:changed:proposal:P3:2", "3:clause_added:proposal:P5:4", "4:clause_removed:revert:P5:4"]), J(kinds("401")));
const p3 = h["401"].find((e) => e.n === "P3");
check("a proposal's entry carries its before and after clause text, its vote and the commit", p3.changes.length === 1 && p3.changes[0].clause === "401.1" && /10 points/.test(p3.changes[0].before) && /15 points/.test(p3.changes[0].after) && p3.votes === "3-0" && /^[0-9a-f]{7}$/.test(p3.sha) && p3.what === "Clause 401.1 changed" && p3.reason === "Edit clause 401.1 (Points) to read", J(p3));
check("a ticket's commit adds a rule: rev 1 is W4, with the ticket's title as the reason (day 3)", h["706"][h["706"].length - 1].n === "W4" && h["706"].at(-1).source === "ticket" && h["706"].at(-1).reason === "Pancake the Bengal cat" && h["706"].at(-1).day === 3 && h["706"].at(-1).kind === "added", J(h["706"].at(-1)));
const op = h["102"].find((e) => e.source === "operator");
check("an operator's commit (no trailer) is source operator with no item, its subject as the reason, and the day the game was in: after day-3 was tagged it is day 4", op && op.n === null && /^102\.1: say "joined the game"/.test(op.reason) && op.day === 4 && op.kind === "changed", J(op));
check("a repeal (the rule's heading is gone) is the last entry of that rule: kind repealed, P6, day 5, and it keeps the clause text that went", h["102"][0].kind === "repealed" && h["102"][0].n === "P6" && h["102"][0].day === 5 && /joined/.test(h["102"][0].changes[0].before), J(h["102"][0]));
check("a revert is its own entry, source revert naming the item it reverts", h["401"][0].source === "revert" && h["401"][0].n === "P5" && h["401"][0].what === "Clause 401.2 removed" && h["401"][0].changes[0].op === "removed", J(h["401"][0]));
check("a move: 706 ends with 'Moved to 707'; 707 begins with the history it carried (W4's rev 1, as rule 706) and then 'Moved here from 706'", h["706"][0].kind === "moved" && h["706"][0].moved_to === "707" && h["707"].length === 2 && h["707"][1].n === "W4" && h["707"][1].was === "706" && h["707"][0].kind === "moved" && h["707"][0].moved_from === "706" && h["707"][0].rev === 2, J(h["707"]));
check("a commit that changes RULES.md's spacing and no rule adds no entry", Object.values(h).flat().every((e) => e.sha !== git(g.dir, "rev-parse", "--short=7", "HEAD").trim()));
check("every rule's revs run 1..n with no gap, newest first", Object.values(h).every((l) => l.every((e, i) => e.rev === l.length - i)));
check("an untouched rule has exactly one entry (rev 1, the starter)", h["101"].length === 1 && h["101"][0].source === "starter" && h["101"][0].day === 0);
check("the document counts the commits that changed RULES.md and holds the sha-256 of the final RULES.md", gen.commits === 9 && /^[0-9a-f]{64}$/.test(gen.rules_sha) && gen.version === 1, J([gen.commits, gen.rules_sha]));
const s1 = serializeHistory(gen), s2 = serializeHistory(generateRuleHistory(g.dir).doc);
check("the file is deterministic (the same log gives the same bytes) and reads back", s1 === s2 && readHistory(s1)?.commits === gen.commits && s1.split("\n").length > 20 && s1.endsWith("}}\n"));
g.tag("day-9");
check("a tag made later does not change what an earlier commit counts under (the day comes from the tags BELOW a commit)", serializeHistory(generateRuleHistory(g.dir).doc) === s1);
const sum = summarizeHistory(gen);
check("the summary counts rules, changes after rev 1 and entries per source (a moved rule's carried entry counts under its new number too)", sum.rules === 5 && sum.bySource.proposal === 3 && sum.bySource.ticket === 2 && sum.bySource.operator === 3 && sum.bySource.revert === 1 && sum.bySource.starter === 3 && sum.changesAfterFirst === 7, J(sum));

console.log("reading the book and the commit");
{
  const book = parseBook(`# R\n\n## 100. Core\n\n### 101 Follow [u]\n**101.1** One\nmore of one.\n\n**101.2** Two\n\n### 102 Gone [Moved to 302]\n\n### 103 Old\n[Repealed]\n\n## 200. Block [m]\n\n### 201 Inherits\nText under the title.\n`);
  check("parseBook: a clause continues over lines, a tombstone is read, a rule takes its block's mark, text under a title is the clause \"\"", book.get("101").clauses.get("101.1") === "One more of one." && book.get("102").tomb?.to === "302" && book.get("103").tomb?.kind === "repealed" && book.get("201").mark === "majority" && book.get("201").clauses.get("") === "Text under the title." && book.get("101").mark === "unanimous");
  const old = parseBook("## Core rules\n\n**101. Follow the rules.** Every player must follow\nthe rules.\n");
  check("parseBook reads the first books too: \"**101. Title.** text\" is a rule", old.get("101").title === "Follow the rules" && old.get("101").clauses.get("") === "Every player must follow the rules.");
  check("similarity ignores the numbers a text cites (a renumbering changes them all)", similarity(parseBook("### 201 A [m]\n**201.1** See rule 301 for it.").get("201"), parseBook("### 205 A [m]\n**205.1** See rule 402 for it.").get("205")) === 1);
  const e = (subject, body = "", first = false) => sourceOf({ subject, body, first });
  check("sourceOf: starter, proposal, ticket, revert, operator; a subject alone is enough when the trailer is missing; a merge takes its pull request's title", e("x", "", true).source === "starter" && e("P7: Add rule (day 3, 2-0)").n === "P7" && e("W2: Pancake (day 4, commission)").n === "W2" && e("Revert W2: not built (day 4)", "Reverts-Ticket: W2").source === "revert" && e("Fix 107.1").source === "operator" && e("Merge pull request #28 from a/b", "Say it once").reason === "Say it once");
  check("sourceOf: a merged pull request titled \"P<n>: ...\" lands that proposal; one titled otherwise stays the operator's", e("Merge pull request #56 from a/b", "P140: clause 404.7 Endings carried out").n === "P140" && e("Merge pull request #56 from a/b", "P140: clause 404.7 Endings carried out").source === "proposal" && e("Merge pull request #56 from a/b", "P140: clause 404.7 Endings carried out").reason === "clause 404.7 Endings carried out" && e("Merge pull request #57 from a/b", "Fix P140 typo").source === "operator");
}

console.log("a number that already has a history");
{
  // 301 "Old" is changed, then 302 "New" moves into 301 while the old 301 goes: the number keeps the old rule's story, the repeal, and then the moved rule's, revs 1..n in a row
  const book = (rules) => `# Rules\n\n## 300. Block\n\n${rules.join("\n\n")}\n`;
  const old1 = "### 301 Old [m]\n**301.1** The old rule first clause says one thing about the island.\n\n**301.2** The old rule second clause says another thing about boats.";
  const old2 = old1.replace("one thing", "a different thing");
  const nw = (n) => `### ${n} New [m]\n**${n}.1** The new rule carries entirely different words about gardens and flowers.\n\n**${n}.2** Its second clause speaks of wells, buckets and long ropes.`;
  const C = (i, text, subject = `op ${i}`) => ({ sha: String(i).repeat(40), subject, body: "", date: "2026-11-2" + i, first: i === 1, day: 0, text });
  const hh = buildHistory([C(1, book([old1, nw(302)])), C(2, book([old2, nw(302)])), C(3, book([nw(301)]))]).rules;
  const seq = hh["301"].map((e) => `${e.rev}:${e.kind}${e.was ? ":was " + e.was : ""}`).reverse();
  check("a rule that moves into a number the old rule left keeps that number's whole story (added, changed, repealed) and then carries the moved rule's: revs run 1..n, the carried ones say `was`", J(seq) === J(["1:added", "2:changed", "3:repealed", "4:added:was 302", "5:moved"]) && hh["302"].at(0).kind === "moved" && hh["302"].at(0).moved_to === "301", J(seq));
  check("the carried entries keep their own text (rule 302's first clause is still there, as a rev of 301)", hh["301"].some((e) => e.was === "302" && e.changes.some((c) => /gardens/.test(c.after ?? ""))), J(hh["301"].map((e) => e.what)));
}
{
  // a swap and a chain in one commit: 201 -> 202 and 202 -> 203 (each number then holds the rule that came from below it)
  const rule = (n, word) => `### ${n} R${word} [m]\n**${n}.1** Every ${word}one ${word}two ${word}three ${word}four ${word}five.\n\n**${n}.2** Whoever ${word}six ${word}seven ${word}eight ${word}nine ${word}ten.`;
  const book = (rs) => `# Rules\n\n## 200. Block\n\n${rs.join("\n\n")}\n`;
  const C = (i, text) => ({ sha: String(i).repeat(40), subject: `op ${i}`, body: "", date: "2026-11-2" + i, first: i === 1, day: 0, text });
  const hh = buildHistory([C(1, book([rule(201, "alpha"), rule(202, "bravo")])), C(2, book([rule(202, "alpha"), rule(203, "bravo")]))]).rules;
  const seq = (n) => hh[n].map((e) => `${e.rev}:${e.kind}${e.was ? ":was " + e.was : ""}`).reverse();
  check("a chain in one commit (201 -> 202, 202 -> 203): each number's revs run 1..n; the new 202 carries 201's story, the new 203 carries 202's (not 202's own move-out)", J(seq("201")) === J(["1:added", "2:moved"]) && J(seq("202")) === J(["1:added", "2:moved", "3:added:was 201", "4:moved"]) && J(seq("203")) === J(["1:added:was 202", "2:moved"]), J([seq("201"), seq("202"), seq("203")]));
}
{
  // a rule renumbered AND edited in one commit keeps the edit: the destination's entry says it moved and what else changed
  const R = (n, pts, mark) => `### ${n} Points [${mark}]\n**${n}.1** A player whose proposal passes gets ${pts} points when it is applied, as the voters decided.\n\n**${n}.2** The points are added to the score.`;
  const book = (r) => `# Rules\n\n## 400. Block\n\n${r}\n`;
  const C = (i, text) => ({ sha: String(i).repeat(40), subject: `op ${i}`, body: "", date: "2026-11-2" + i, first: i === 1, day: 0, text });
  const hh = buildHistory([C(1, book(R(401, 10, "m"))), C(2, book(R(405, 20, "u")))]).rules;
  const last = hh["405"][0];
  check("a rule renumbered and edited in one commit: the new number's entry says it moved and what else changed (the clause's words and the mark), with before and after", last.kind === "moved" && /Moved here from 401/.test(last.what) && /Clause 405\.1 changed/.test(last.what) && last.changes.some((c) => c.clause === "405.1" && /10 points/.test(c.before) && /20 points/.test(c.after)) && last.changes.some((c) => c.op === "mark" && c.after === "unanimous") && hh["401"][0].what === "Moved to 405", J(last));
}
console.log("days, subjects and cuts");
{
  check("dayOf: an operator's prose that says \"(day 3)\" is not a date (the game was in day 6 after day-5), a night's subject is its own day", dayOf({ subject: "fix the thing (day 3) again", body: "" }, 5) === 6 && dayOf({ subject: "P4: Add rule (day 3, 2-0)", body: "Proposal: P4" }, 5) === 3 && dayOf({ subject: "Revert P4: not applied (day 3)", body: "Reverts-Proposal: P4" }, 5) === 3 && dayOf({ subject: "x", body: "" }, 0) === 0 && dayOf({ subject: "x", body: "" }, null) === 0);
  const long = "ab ".repeat(300).trim();   // index 599 is a space: the cut lands exactly on a word's end
  const mk = (t) => parseBook(`### 101 R [u]\n**101.1** ${t}\n`);
  const hx = buildHistory([{ sha: "a".repeat(40), subject: "Starter", body: "", date: "2026-11-18", first: true, day: 0, text: `### 101 R [u]\n**101.1** short\n` }, { sha: "b".repeat(40), subject: "edit", body: "", date: "2026-11-19", first: false, day: 0, text: `### 101 R [u]\n**101.1** ${long}\n` }]).rules["101"][0].changes[0].after;
  check("a long clause is cut at 600 characters with an ellipsis, and a cut that lands exactly on a word's end keeps that word", hx.length === 600 && hx.endsWith("ab…") && mk("x").size === 1, `${hx.length} ${hx.slice(-8)}`);
}

// ---- the check: no change to the rules can skip the file ----------------------------------------------------------------
console.log("the currency check");
{
  const c = repo();
  c.commit(RULES([R101, R401()]), "Starter rules"); c.tag("day-0"); c.tag("day-1");
  check("with no file the check passes unless the game requires one, and says how to make it when it does", checkRuleHistory(c.dir) === null && /missing[\s\S]*rule-history\.mjs/.test(checkRuleHistory(c.dir, { required: true }) ?? ""));
  const cli = (...a) => spawnSync(process.execPath, [join(ROOT, "scripts/rule-history.mjs"), c.dir, ...a], { encoding: "utf8" });
  const w = cli("--write");
  check("--write writes rules-history.json and prints the summary", w.status === 0 && existsSync(join(c.dir, "rules-history.json")) && /wrote rules-history\.json/.test(w.stdout), w.stdout + w.stderr);
  git(c.dir, "add", "-A"); git(c.dir, "commit", "-q", "-m", "Rule history");
  check("the file is current right after it is generated, and the history commit itself changes no rule", checkRuleHistory(c.dir) === null && cli("--check").status === 0);
  c.commit(RULES([R101, R401(["A player whose proposal passes gets 20 points."])]), "401.1: 20 points (Chalant's change)", { "rules-history.json": readFileSync(join(c.dir, "rules-history.json"), "utf8") });
  const stale = checkRuleHistory(c.dir);
  check("a change to RULES.md that skipped the file FAILS the check, naming the rule and the command that fixes it", /out of date/.test(stale ?? "") && /401/.test(stale) && /rule-history\.mjs/.test(stale) && cli("--check").status === 1, String(stale));
  check("--check --loose only asks that the file was made for this RULES.md: it fails on the stale file above, and passes for a file whose shas are a branch's (a squash merge)", cli("--check", "--loose").status === 1 && (() => { const d = readHistory(readFileSync(join(c.dir, "rules-history.json"), "utf8")); return d.rules_sha !== generateRuleHistory(c.dir).doc.rules_sha; })());
  const untagged = generateRuleHistory(c.dir).text;
  c.tag("day-3");
  check("a day tag put ON the operator's own commit does not change the day that commit counts under (only the tags below it count)", generateRuleHistory(c.dir).text === untagged && readHistory(untagged).rules["401"][0].day === 2);
  cli("--write"); git(c.dir, "add", "-A"); git(c.dir, "commit", "-q", "-m", "Rule history");
  check("regenerated and committed, the same check PASSES", checkRuleHistory(c.dir) === null && cli("--check").status === 0);
  {
    // a squash merge: the file was made on a branch (its commit shas are the branch's), main's RULES.md is the same text
    const d = readHistory(readFileSync(join(c.dir, "rules-history.json"), "utf8"));
    for (const list of Object.values(d.rules)) for (const e of list) e.sha = "bbbbbbb";
    writeFileSync(join(c.dir, "rules-history.json"), serializeHistory(d));
    check("a file whose commit shas are a squashed branch's fails the strict check (the night regenerates it) and passes --loose (the game's own CI)", checkRuleHistory(c.dir) !== null && cli("--check").status === 1 && checkRuleHistory(c.dir, { loose: true }) === null && cli("--check", "--loose").status === 0);
    cli("--write");
  }
  check("the check is a pure function of the document and the file: a different file text is a problem, the same text is not", currencyProblem(gen, serializeHistory(gen)) === null && /out of date/.test(currencyProblem(gen, serializeHistory({ ...gen, commits: 1 })) ?? "") && /not a version-1/.test(currencyProblem(gen, "{}") ?? ""));
}

// ---- the bundler: the build fails a game whose file is out of date, then passes ---------------------------------------------
console.log("the bundler");
{
  const base = join(work, "remote"), dir = join(base, "owner", "game");
  mkdirSync(dir, { recursive: true });
  git(dir, "init", "-q", "-b", "main");
  cpSync(join(ROOT, "tests/fixtures/games/bundled"), dir, { recursive: true });
  unlinkSync(join(dir, "rules-history.json"));   // the fixture's own file belongs to the browser test; this repo starts with none
  const rulesAt = () => readFileSync(join(dir, "RULES.md"), "utf8");
  const commit = (m) => { git(dir, "add", "-A"); git(dir, "commit", "-q", "-m", m); };
  const manifest = join(work, "manifest.json");
  const setManifest = (o = {}) => writeFileSync(manifest, J({ engine: 1, games: { "rickshaw-1": { repo: "owner/game", ...o } } }));
  setManifest();
  const run = (extra = {}) => { const out = join(work, "out-" + Math.random().toString(36).slice(2)); const l = console.log; console.log = () => {}; try { bundleGames({ BUNDLE_OUT: out, GAMES_MANIFEST: manifest, GAMES_GIT_BASE: `file://${base}`, BUNDLE_SKIP_TESTS: "1", ...extra }); return { out, err: null }; } catch (e) { return { out, err: e }; } finally { console.log = l; } };
  const bundled = (r) => (existsSync(join(r.out, "games.ts")) ? readFileSync(join(r.out, "games.ts"), "utf8") : "");

  commit("day 0"); git(dir, "tag", "day-0");
  writeFileSync(join(dir, "RULES.md"), rulesAt().replace("at most 8 players", "at most 6 players")); commit("P1: Edit clause 201.1 (Game size) to read: (day 1, 2-0)\n\nProposal: P1"); git(dir, "tag", "day-1");
  let r = run();
  check("a game with no rules-history.json still bundles: the history its git log gives is in the bundle (and the build says so)", r.err === null && /ruleHistory: \{[^\n]*"201":\[/.test(bundled(r)) && /"n":"P1"/.test(bundled(r)), String(r.err?.message ?? ""));

  setManifest({ ruleHistory: "required" });
  r = run();
  check("a game whose manifest entry says ruleHistory: required fails the build without the file", r.err instanceof BundleError && /rules-history\.json is missing/.test(r.err.message), String(r.err?.message ?? "no error").slice(0, 200));
  r = run({ RULE_HISTORY_CHECK: "warn" });
  check("the warn valve does not relax a required file: a game that requires it and has none still fails", r.err instanceof BundleError && /rules-history\.json is missing/.test(r.err.message), String(r.err?.message ?? "no error").slice(0, 200));
  setManifest();

  execFileSync(process.execPath, [join(ROOT, "scripts/rule-history.mjs"), dir, "--write"], { stdio: "ignore" }); commit("Rule history"); git(dir, "tag", "day-1.1");
  r = run();
  check("with a current file the build passes and bundles that file's history", r.err === null && /"n":"P1"/.test(bundled(r)), String(r.err?.message ?? ""));

  writeFileSync(join(dir, "RULES.md"), rulesAt().replace("at most 6 players", "at most 7 players")); commit("P2: Edit clause 201.1 (Game size) to read: (day 2, 3-0)\n\nProposal: P2"); git(dir, "tag", "day-2");
  r = run();
  check("RULES.md changed and the file did not: the build FAILS, naming the rule and the fix (the moderator's night regenerates it before the tag; an operator must too)", r.err instanceof BundleError && /rules-history\.json is out of date/.test(r.err.message) && /201/.test(r.err.message) && /rule-history\.mjs/.test(r.err.message), String(r.err?.message ?? "no error").slice(0, 300));
  check("and a failed build writes no half bundle", !existsSync(join(r.out, "games.ts")));
  r = run({ RULE_HISTORY_CHECK: "warn" });
  check("RULE_HISTORY_CHECK=warn (the emergency valve for a build blocked by a stale file) bundles the history the log gives, which has P2, instead of failing", r.err === null && /"n":"P2"/.test(bundled(r)), String(r.err?.message ?? ""));
  setManifest({ ruleHistory: "require" });
  r = run();
  check("a misspelled manifest value (ruleHistory: \"require\") fails the build rather than silently not requiring it", r.err instanceof BundleError && /ruleHistory may only be "required"/.test(r.err.message), String(r.err?.message ?? "no error").slice(0, 200));
  setManifest();

  execFileSync(process.execPath, [join(ROOT, "scripts/rule-history.mjs"), dir, "--write"], { stdio: "ignore" }); commit("Rule history"); git(dir, "tag", "day-2.1");
  r = run();
  check("regenerated, committed and tagged: the same build PASSES, and its history has P2 at day 2", r.err === null && /"n":"P2"[^\n]*"day":2|"day":2[^\n]*"n":"P2"/.test(bundled(r)), String(r.err?.message ?? ""));

  writeFileSync(join(dir, "rules-history.json"), "not json"); commit("garbage"); git(dir, "tag", "day-2.2");
  r = run();
  check("a file that is not a rule history fails the build", r.err instanceof BundleError && /not a version-1 rule history/.test(r.err.message), String(r.err?.message ?? "no error").slice(0, 200));

  // a fixture folder (GAMES_SOURCE) has no git: its file, if any, is bundled as it is
  const fx = join(work, "fixtures"); mkdirSync(fx);
  cpSync(join(ROOT, "tests/fixtures/games/bundled"), join(fx, "bundled"), { recursive: true });
  writeFileSync(join(fx, "bundled", "rules-history.json"), serializeHistory({ version: 1, rules_sha: null, commits: 1, rules: { "101": [{ rev: 1, kind: "added", what: "Added", source: "starter", n: null, reason: "x", day: 0, sha: "abc1234", date: "2026-11-18", changes: [] }] } }));
  r = run({ GAMES_SOURCE: fx });
  check("a fixture game's rules-history.json rides in the bundle", r.err === null && /"101":\[\{"rev":1/.test(bundled(r)), String(r.err?.message ?? ""));
}

// ---- the night: the moderator regenerates it in the same commit flow, before the tag -----------------------------------------
console.log("the night");
{
  const n = repo();
  n.commit(RULES([R101, R401()]), "Starter rules"); n.tag("day-0");
  n.commit(RULES([R101, R401(["A player whose proposal passes gets 15 points."])]), "P3: Edit clause 401.1 (Points) to read: (day 1, 3-0)\n\nProposal: P3");
  const logged = [];
  const sha = commitRuleHistory(n.dir, { day: 1, log: (e) => logged.push(e) });
  const files = git(n.dir, "show", "--name-only", "--format=%s", "HEAD").trim().split("\n").filter(Boolean);
  check("the night commits rules-history.json on its own after the proposals' commits: subject 'Rule history for day 1', only that file, logged", !!sha && files[0] === "Rule history for day 1" && files.slice(1).join() === "rules-history.json" && logged[0]?.event === "rule_history", J([files, logged]));
  const doc = readHistory(readFileSync(join(n.dir, "rules-history.json"), "utf8"));
  check("it holds the proposal's change (P3, day 1) with its before and after, and the check passes on the tree the day tag will point at", doc.rules["401"][0].n === "P3" && doc.rules["401"][0].day === 1 && checkRuleHistory(n.dir) === null);
  check("a rerun, or a night with nothing new, makes no commit", commitRuleHistory(n.dir, { day: 1 }) === null && git(n.dir, "log", "--format=%s", "-3").split("\n").filter(Boolean).length === 3);
  n.commit(RULES([R101, R401(["A player whose proposal passes gets 20 points."])]), "401.1: an operator's edit");
  check("an operator's edit since the last night is picked up by the next night's commit", commitRuleHistory(n.dir, { day: 2 }) !== null && readHistory(readFileSync(join(n.dir, "rules-history.json"), "utf8")).rules["401"][0].source === "operator");
}

// the folder this run made is the only thing it removes
if (work.startsWith(realpathSync(tmpdir()) + sep) && /rule-history-test-/.test(work)) rmSync(work, { recursive: true, force: true });
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
