// A game's rule history, generated from its git log (src/lib/rule-history.js has the format and the diff).
//   node scripts/rule-history.mjs <game repo folder>            print a summary (rules with history, changes per source)
//   node scripts/rule-history.mjs <game repo folder> --write    write <folder>/rules-history.json (commit it: a follow-up commit, since an entry names
//                                                               the commit it describes and a commit can't hold its own sha)
//   node scripts/rule-history.mjs <game repo folder> --check    exit 1 with the reason when the committed file is not what the log gives now
//                                                               (--loose: only that it was made for THIS RULES.md, which holds for a squash-merged change whose
//                                                               commit shas were its branch's; the bundler is always strict, and the night regenerates the shas)
//   --json prints the document instead of the summary.
// Who runs it: the moderator after each night's commits, before the day tag (moderator/process-day.mjs `commitRuleHistory`); the operator
// after any change they commit to RULES.md; the bundler on every deploy, which fails a game whose file is out of date.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { buildHistory, currencyProblem, dayOf, readHistory, serializeHistory } from "../src/lib/rule-history.js";

export const HISTORY_FILE = "rules-history.json";

const git = (dir, args, opts = {}) => {
  try { return execFileSync("git", args, { cwd: dir, encoding: "utf8", maxBuffer: 64 << 20, timeout: 120_000, stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, GIT_TERMINAL_PROMPT: "0" } }); }
  catch (e) { if (opts.allowFail) return null; throw new Error(`git ${args.join(" ")} failed: ${String(e.stderr || e.message).trim().split("\n").pop()}`); }
};

// The day tags: day-N and day-N.K. A commit's ancestor day is the highest N among the day tags strictly below it (its parent and back):
// a tag on the commit itself, made after the file was written, must not change the day it counts under.
const DAY_TAG = /^day-(\d{1,6})(?:\.(\d{1,4}))?$/;
const ancestorDay = (dir, sha) => {
  const out = git(dir, ["tag", "--merged", `${sha}^`, "--list", "day-*"], { allowFail: true });
  let best = null;
  for (const t of (out ?? "").split("\n")) { const m = DAY_TAG.exec(t.trim()); if (m && (best === null || Number(m[1]) > best)) best = Number(m[1]); }
  return best;
};

/**
 * The commits on HEAD's first-parent line that changed RULES.md, oldest first, each with RULES.md as it left it:
 * [{ sha, subject, body, date, first, day, text }]. @rule 101
 */
export function readRulesCommits(dir) {
  const revs = git(dir, ["rev-list", "--first-parent", "--reverse", "HEAD"]).split("\n").filter(Boolean);
  if (!revs.length) return [];
  // RULES.md's blob at each commit, in one call; a commit changes it when its blob differs from its parent's on the first-parent line.
  const lines = execFileSync("git", ["cat-file", "--batch-check"], { cwd: dir, timeout: 120_000, input: revs.map((r) => `${r}:RULES.md`).join("\n") + "\n", encoding: "utf8", maxBuffer: 64 << 20 }).split("\n");
  const out = [];
  let prev = null;
  revs.forEach((sha, i) => {
    const m = /^([0-9a-f]{40}) blob /.exec(lines[i] ?? "");
    const b = m ? m[1] : null;
    if (b !== null && b !== prev) out.push({ sha, first: out.length === 0 });
    prev = b;
  });
  return out.map((c) => {
    const meta = git(dir, ["show", "-s", "--format=%s%x1f%b%x1f%cs", c.sha]).replace(/\n$/, "").split("\x1f");
    const commit = { sha: c.sha, subject: meta[0], body: meta[1] ?? "", date: meta[2] ?? "", first: c.first, text: git(dir, ["show", `${c.sha}:RULES.md`]) };
    return { ...commit, day: dayOf(commit, c.first ? null : ancestorDay(dir, c.sha)) };
  });
}

/** The generated history of the game checked out in `dir` (its HEAD): { doc, text }. @rule 101 */
export function generateRuleHistory(dir) {
  const commits = readRulesCommits(dir);
  const file = join(dir, "RULES.md");
  const current = existsSync(file) ? readFileSync(file) : Buffer.alloc(0);
  const doc = buildHistory(commits, { rulesSha: createHash("sha256").update(current).digest("hex") });
  return { doc, text: serializeHistory(doc) };
}

/**
 * The currency check on a game folder: null when rules-history.json is what RULES.md's git log gives now, else the sentence that says how it is stale.
 * A game with no file is fine unless `required`. @rule 101
 */
export function checkRuleHistory(dir, { required = false, loose = false } = {}) {
  const { doc } = generateRuleHistory(dir);
  const p = join(dir, HISTORY_FILE);
  const text = existsSync(p) ? readFileSync(p, "utf8") : null;
  if (loose && text !== null) {
    const file = readHistory(text);
    if (!file) return currencyProblem(doc, text, { required });
    return file.rules_sha === doc.rules_sha ? null : `rules-history.json was made for another RULES.md (its rules_sha is not this file's). It is generated: run \`node scripts/rule-history.mjs <game folder> --write\` and commit it.`;
  }
  return currencyProblem(doc, text, { required });
}

/** Counts for a report: rules with history, changes by source. @rule 101 */
export function summarizeHistory(doc) {
  const bySource = {}, byKind = {};
  let entries = 0, changes = 0, rulesWithChanges = 0;
  for (const list of Object.values(doc.rules)) {
    entries += list.length;
    if (list.length > 1) rulesWithChanges++;
    for (const e of list) {
      bySource[e.source] = (bySource[e.source] ?? 0) + 1;
      byKind[e.kind] = (byKind[e.kind] ?? 0) + 1;
      if (e.rev > 1) changes++;
    }
  }
  return { rules: Object.keys(doc.rules).length, rulesWithChanges, entries, changesAfterFirst: changes, bySource, byKind, commits: doc.commits };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  const dir = args.find((a) => !a.startsWith("--"));
  if (!dir) { console.error("usage: node scripts/rule-history.mjs <game repo folder> [--write | --check | --json]"); process.exit(2); }
  const root = resolve(dir);
  try {
    if (args.includes("--check")) {
      const problem = checkRuleHistory(root, { loose: args.includes("--loose") });
      if (problem) { console.error(problem); process.exit(1); }
      console.log("rules-history.json is current");
    } else {
      const { doc, text } = generateRuleHistory(root);
      if (args.includes("--write")) { writeFileSync(join(root, HISTORY_FILE), text); console.log(`wrote ${HISTORY_FILE}: ${JSON.stringify(summarizeHistory(doc))}`); }
      else if (args.includes("--json")) process.stdout.write(text);
      else console.log(JSON.stringify(summarizeHistory(doc), null, 1));
    }
  } catch (e) { console.error(String(e.message || e)); process.exit(1); }
}
