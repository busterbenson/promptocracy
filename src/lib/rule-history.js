// The history of every rule, read from the one record every change passes through: the game repo's git log of RULES.md.
// Pure functions only (no node, no git): scripts/rule-history.mjs reads the commits and calls these, the moderator regenerates the file
// after each night, the bundler checks it, and public/js/rulebook.js draws it.
//
// The generated file is `rules-history.json` at the top of a game repo. It is never written by hand, and the model never touches it
// (moderator/process-day.mjs ALLOWED does not list it). Shape (version 1):
//   { version, rules_sha, commits, rules: { "<rule number>": [entry, ...] } }       entries newest first
//   entry = { rev, kind, what, source, n, reason, day, sha, date, votes?, moved_from?, moved_to?, was?, changes: [change, ...] }
//     was     set on an entry carried over from the number the rule had before it moved ("202")
//     rev     1 is the rule as it was first written (the starter, or the proposal that added it); each later change is the next rev
//     kind    added | replaced | changed | clause_added | clause_removed | clauses | retitled | marked | moved | repealed
//     what    one plain line: "Clause 401.2 changed", "Clause 401.3 added", "Moved to 302"
//     source  starter | proposal | ticket | operator | revert;  n is the item ("P38", "W12"), null for the starter and an operator's commit
//     reason  the proposal's or ticket's title, or the operator commit's subject
//     day     the game day it counts under: the "(day N" of a night's commit, else the day the game was in (latest day-N tag below it, plus one)
//     sha     the commit's first 7 characters;  date the commit's date (YYYY-MM-DD)
//     change  { clause: "401.2" | "" (the rule's own text) | null, op: added | changed | removed | title | mark, before?, after? }, texts cut at CLIP
// A rule is told apart from another by its number and title, and a rule that vanishes while a new one carries (most of) its clauses is
// MOVED, not repealed and added: a renumbering is one line on each rule, not a repeal of one and a birth of the other.

export const HISTORY_VERSION = 1;
export const CLIP = 600;

const clip = (t, n = CLIP) => { const s = String(t ?? ""); if (s.length <= n) return s; const cut = s.slice(0, n - 1); return (/\s/.test(s[n - 1]) ? cut.trimEnd() : cut.replace(/\s+\S*$/, "")) + "…"; };
const squash = (s) => String(s ?? "").replace(/\s+/g, " ").trim();
const MARK = /\s*\[(unanimous|majority|u|m)\]\s*$/;
const TOMB = /\[(Repealed|Moved to (\d{3}))\]/;
const num = (a, b) => Number(a) - Number(b);

/**
 * RULES.md as rules (the three formats the game has used: "**101. Title.** text", "### 101 Title" with text under it, and clauses): Map(number -> { num, title, mark, tomb, clauses: Map(label -> text) }). A clause's label is "401.2"; text under a rule's title
 * before its first clause (a book from before rule 109.1) is the clause "". A "[Repealed]" line under a heading, or "[Moved to 302]" at the end of
 * it or on a line of its own, makes the rule a tombstone: { kind: "repealed" } or { kind: "moved", to: "302" }.
 * @rule 101, 109.1
 */
export function parseBook(md) {
  const rules = new Map();
  let rule = null, label = null, blockMark = null;
  const text = String(md ?? "").replace(/<!--[\s\S]*?-->/g, (c) => c.replace(/[^\n]/g, ""));
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    let m;
    if ((m = /^##\s+\S/.exec(line))) { const k = MARK.exec(line); blockMark = k ? (k[1][0] === "u" ? "unanimous" : "majority") : null; rule = null; label = null; continue; }
    if ((m = /^###\s+(\d+)\s+(.+?)\s*$/.exec(line))) {
      let title = m[2], tomb = null;
      const t = TOMB.exec(title);
      if (t) { tomb = t[1] === "Repealed" ? { kind: "repealed" } : { kind: "moved", to: t[2] }; title = title.replace(TOMB, "").trim(); }
      const k = MARK.exec(title);
      rule = { num: m[1], title: title.replace(MARK, "").trim(), mark: k ? (k[1][0] === "u" ? "unanimous" : "majority") : blockMark, tomb, clauses: new Map() };
      rules.set(rule.num, rule); label = null;
      continue;
    }
    // the first books: "**101. Follow the rules.** text" is the rule's title and its text on one line
    if ((m = /^\*\*(\d{3})\.\s+(.+?)\.?\*\*\s*(.*)$/.exec(line))) {
      rule = { num: m[1], title: m[2].trim(), mark: blockMark, tomb: null, clauses: new Map() };
      rules.set(rule.num, rule); label = "";
      if (m[3]) rule.clauses.set("", squash(m[3]));
      continue;
    }
    if (!rule) continue;
    if ((m = /^\*\*(\d+\.\d+)\*\*\s*(.*)$/.exec(line))) { label = m[1]; rule.clauses.set(label, squash(rule.clauses.has(label) ? rule.clauses.get(label) + " " + m[2] : m[2])); continue; }
    if (!line) continue;
    if ((m = /^\[(Repealed|Moved to (\d{3}))\]$/.exec(line))) { rule.tomb = m[1] === "Repealed" ? { kind: "repealed" } : { kind: "moved", to: m[2] }; continue; }
    const k = label ?? "";
    rule.clauses.set(k, squash((rule.clauses.get(k) ?? "") + " " + line));
  }
  return rules;
}

// Two texts alike enough to be the same words once the numbers they cite are ignored (a renumbering changes every citation).
const norm = (t) => squash(t).toLowerCase().replace(/\b\d{3}(?:\.\d+)?\b/g, "#");
const words = (r) => new Set(norm([...r.clauses.values()].join(" ")).split(/[^a-z']+/).filter((w) => w.length >= 5));
/**
 * How alike two rules are, 0 to 1: the share of the larger rule's clauses that the other has too (same words, cited numbers ignored), or, when a
 * rule was reworded throughout (a rename of the moderator, a clause split in two), the share of its longer words the two have in common.
 * @rule 101
 */
export function similarity(b, a) {
  const bs = [...b.clauses.values()].map(norm), as = [...a.clauses.values()].map(norm);
  if (!bs.length && !as.length) return b.title === a.title ? 1 : 0;
  const pool = [...as];
  let hit = 0;
  for (const x of bs) { const i = pool.indexOf(x); if (i >= 0) { hit++; pool.splice(i, 1); } }
  const wb = words(b), wa = words(a);
  let common = 0;
  for (const w of wb) if (wa.has(w)) common++;
  const union = wb.size + wa.size - common;
  return Math.max(hit / Math.max(bs.length, as.length), union ? common / union : 0);
}
// The same rule before and after: the same title, or mostly the same clauses.
const sameRule = (b, a) => b.title === a.title || similarity(b, a) >= 0.5;

const clauseWord = (labels) => (labels.length === 1 ? (labels[0] ? `Clause ${labels[0]}` : "The rule's text") : `Clauses ${labels.map((l) => l || "text").join(", ")}`);
const clauseSort = (x, y) => (x === "" ? -1 : y === "" ? 1 : x.localeCompare(y, "en", { numeric: true }));

/** What changed in a rule that is the same rule before and after: its clause changes, title and mark. [] when nothing did. @rule 101 */
export function ruleChanges(b, a) {
  const out = [];
  // text under a title that became the rule's first clause (rule 109.1) is the same text in a new place
  if (b.clauses.has("") && !a.clauses.has("") && !b.clauses.has(`${b.num}.1`)) {
    const moved = new Map([...b.clauses].map(([l, t]) => [l === "" ? `${b.num}.1` : l, t]));
    b = { ...b, clauses: moved };
  }
  if (b.title !== a.title) out.push({ clause: null, op: "title", before: b.title, after: a.title });
  if ((b.mark ?? null) !== (a.mark ?? null) && (b.mark || a.mark)) out.push({ clause: null, op: "mark", before: b.mark ?? "none", after: a.mark ?? "none" });
  const labels = [...new Set([...b.clauses.keys(), ...a.clauses.keys()])].sort(clauseSort);
  for (const l of labels) {
    const x = b.clauses.get(l), y = a.clauses.get(l);
    if (x === undefined) out.push({ clause: l, op: "added", after: clip(y) });
    else if (y === undefined) out.push({ clause: l, op: "removed", before: clip(x) });
    else if (x !== y) out.push({ clause: l, op: "changed", before: clip(x), after: clip(y) });
  }
  return out;
}

function summarize(changes) {
  const by = (op) => changes.filter((c) => c.op === op).map((c) => c.clause ?? "");
  const ch = by("changed"), ad = by("added"), rm = by("removed");
  const parts = [];
  if (ch.length) parts.push(`${clauseWord(ch)} changed`);
  if (ad.length) parts.push(`${clauseWord(ad)} added`);
  if (rm.length) parts.push(`${clauseWord(rm)} removed`);
  const title = changes.find((c) => c.op === "title"), mark = changes.find((c) => c.op === "mark");
  if (title) parts.push(`Retitled "${title.after}"`);
  if (mark) parts.push(mark.after === "unanimous" ? "Now unanimous" : mark.after === "majority" ? "Now majority" : "Mark removed");
  const groups = [ch, ad, rm, title ? [1] : [], mark ? [1] : []].filter((g) => g.length).length;
  const kind = groups > 1 ? "clauses" : title ? "retitled" : mark ? "marked" : ch.length ? "changed" : ad.length ? "clause_added" : "clause_removed";
  return { kind, what: parts.join("; ") };
}

/**
 * What one commit did to each rule: [{ num, kind, what, changes, moved_from?, moved_to? }], rules in number order.
 * `before` and `after` are parseBook results (an empty Map for the first commit).
 * @rule 101
 */
export function diffBooks(before, after) {
  const gone = [], fresh = [], events = [];
  for (const n of new Set([...before.keys(), ...after.keys()])) {
    const b = before.get(n), a = after.get(n);
    const bLive = b && !b.tomb, aLive = a && !a.tomb;
    if (bLive && aLive) {
      if (sameRule(b, a)) { const changes = ruleChanges(b, a); if (changes.length) events.push({ num: n, ...summarize(changes), changes }); }
      else { gone.push({ num: n, rule: b, to: null }); fresh.push({ num: n, rule: a }); }
    } else if (bLive && !aLive) gone.push({ num: n, rule: b, to: a?.tomb?.kind === "moved" ? a.tomb.to : null });
    else if (aLive && !bLive) fresh.push({ num: n, rule: a });
  }
  // A rule that vanished and a rule that appeared with its clauses are one rule that moved. A "[Moved to N]" marker names its place outright.
  const pairs = [];
  for (const g of gone) for (const f of fresh) {
    const s = g.to === f.num ? 2 : similarity(g.rule, f.rule);
    if (s >= 0.5) pairs.push({ g, f, s });
  }
  pairs.sort((x, y) => y.s - x.s || num(x.g.num, y.g.num) || num(x.f.num, y.f.num));
  const usedG = new Set(), usedF = new Set();
  for (const { g, f } of pairs) {
    if (usedG.has(g.num) || usedF.has(f.num) || g.num === f.num) continue;
    usedG.add(g.num); usedF.add(f.num);
    // what else changed in the same commit (the words, the title, the mark), read with the old clauses under their new numbers
    const moved = { ...g.rule, num: f.num, clauses: new Map([...g.rule.clauses].map(([l, t]) => [l.startsWith(g.num + ".") ? f.num + l.slice(g.num.length) : l, t])) };
    const edits = ruleChanges(moved, f.rule);
    events.push({ num: g.num, kind: "moved", what: `Moved to ${f.num}`, changes: [], moved_to: f.num });
    events.push({ num: f.num, kind: "added", what: `Moved here from ${g.num}${edits.length ? "; " + summarize(edits).what : ""}`, changes: edits, moved_from: g.num });
  }
  // The number kept and the rule it names did not: one line, not a repeal and an addition under one number.
  for (const g of gone) {
    const f = fresh.find((x) => x.num === g.num);
    if (usedG.has(g.num) || !f || usedF.has(f.num)) continue;
    usedG.add(g.num); usedF.add(f.num);
    const cut = (l) => l.slice(0, 8);
    events.push({ num: g.num, kind: "replaced", what: `Replaced "${g.rule.title}": this number now names a different rule`,
      changes: [...cut([...g.rule.clauses].map(([clause, t]) => ({ clause, op: "removed", before: clip(t) }))), ...cut([...f.rule.clauses].map(([clause, t]) => ({ clause, op: "added", after: clip(t) })))] });
  }
  for (const g of gone) if (!usedG.has(g.num)) events.push({ num: g.num, kind: "repealed", what: "Repealed", changes: [...g.rule.clauses].map(([clause, t]) => ({ clause, op: "removed", before: clip(t) })) });
  for (const f of fresh) if (!usedF.has(f.num)) events.push({ num: f.num, kind: "added", what: "Added", changes: [...f.rule.clauses].map(([clause, t]) => ({ clause, op: "added", after: clip(t) })) });
  return events.sort((x, y) => num(x.num, y.num));
}

const DAY_IN_SUBJECT = /\(day (\d+)(?:[,)])/;
/** Who made a commit: { source, n, reason, votes }. The first commit is the starter; a night's commit carries a Proposal: or Ticket: trailer. @rule 107.8, 107.9 */
export function sourceOf(c) {
  const body = String(c.body ?? ""), subject = String(c.subject ?? "").trim();
  const day = DAY_IN_SUBJECT.exec(subject);
  const tidy = (s) => s.replace(/^[PW]\d+:\s*/, "").replace(/\s*\(day \d+(?:,[^)]*)?\)\s*$/, "").replace(/:\s*$/, "").trim();
  const votes = /\(day \d+, (\d+-\d+)\)/.exec(subject)?.[1] ?? null;
  let m;
  // a merge's own subject says nothing; the pull request's title is the first line of its body
  const named = /^Merge (pull request|branch)/.test(subject) ? body.split("\n").map((l) => l.trim()).find(Boolean) ?? subject : subject;
  if (c.first) return { source: "starter", n: null, reason: subject, votes: null };
  if ((m = /^Reverts-Proposal: P(\d+)$/m.exec(body))) return { source: "revert", n: `P${m[1]}`, reason: subject, votes: null };
  if ((m = /^Reverts-Ticket: W(\d+)$/m.exec(body))) return { source: "revert", n: `W${m[1]}`, reason: subject, votes: null };
  if ((m = /^Proposal: P(\d+)$/m.exec(body)) || (day && (m = /^P(\d+): /.exec(subject)))) return { source: "proposal", n: `P${m[1]}`, reason: tidy(subject), votes };
  // an operator's pull request that lands a passed proposal is titled "P<n>: ..." (a merge commit keeps none of its branch's trailers)
  if (named !== subject && (m = /^P(\d+): /.exec(named))) return { source: "proposal", n: `P${m[1]}`, reason: tidy(named), votes: null };
  if ((m = /^Ticket: W(\d+)$/m.exec(body)) || (day && /commission\)\s*$/.test(subject) && (m = /^W(\d+): /.exec(subject)))) return { source: "ticket", n: `W${m[1]}`, reason: tidy(subject), votes: null };
  return { source: "operator", n: null, reason: named, votes: null };
}

/**
 * The game day a commit counts under. `ancestorDay` is the highest day of a day-N tag the commit has below it (null: none): the game had
 * moved on to the next day once that night was tagged, so an operator's commit made then is the next day's. Day 0 is setup.
 * @rule 107.8
 */
export function dayOf(c, ancestorDay) {
  // "(day N" in a subject is the night's own (a proposal's, a ticket's, a revert's); an operator's prose that happens to say "(day 3)" is not a date
  const item = !c.first && sourceOf(c).source !== "operator";
  const s = item ? DAY_IN_SUBJECT.exec(String(c.subject ?? "")) : null;
  if (s) return Number(s[1]);
  if (c.first || !ancestorDay) return 0;
  return ancestorDay + 1;
}

/**
 * The history of every rule, from the commits that changed RULES.md, oldest first:
 *   [{ sha, subject, body, date, first, day (from dayOf), text }]  `text` is RULES.md as that commit left it.
 * `rulesSha` is the sha-256 of the final RULES.md. Deterministic: the same commits give the same file, byte for byte.
 * @rule 101, 107.8
 */
export function buildHistory(commits, { rulesSha } = {}) {
  const per = new Map();   // rule number -> entries, oldest first
  let book = new Map();
  for (const c of commits) {
    const next = parseBook(c.text);
    const src = sourceOf(c);
    const before = new Map([...per].map(([k, v]) => [k, v.slice()]));   // what each rule's history was before this commit
    // a rule that moved takes its history with it: the number it moves into starts from the history of the one it left
    const events = diffBooks(book, next).sort((x, y) => (x.moved_from ? 1 : 0) - (y.moved_from ? 1 : 0) || num(x.num, y.num));
    for (const ev of events) {
      // A number that already has a history (a different rule held it, and left or was repealed in this commit) keeps it: the moved rule's entries follow, renumbered
      // so the revs of the number run 1..n.
      const own = per.get(ev.num) ?? [];
      const carried = ev.moved_from ? (before.get(ev.moved_from) ?? []).map((e, i) => ({ ...e, rev: own.length + i + 1, was: e.was ?? ev.moved_from })) : null;
      const list = carried ? [...own, ...carried] : own;
      list.push({
        rev: list.length + 1, kind: ev.moved_from ? "moved" : ev.kind, what: ev.what, source: src.source, n: src.n, reason: src.reason, day: c.day, sha: c.sha.slice(0, 7), date: c.date,
        ...(src.votes ? { votes: src.votes } : {}), ...(ev.moved_from ? { moved_from: ev.moved_from } : {}), ...(ev.moved_to ? { moved_to: ev.moved_to } : {}),
        changes: ev.changes,
      });
      per.set(ev.num, list);
    }
    book = next;
  }
  const rules = {};
  for (const n of [...per.keys()].sort(num)) rules[n] = per.get(n).reverse();
  return { version: HISTORY_VERSION, rules_sha: rulesSha ?? null, commits: commits.length, rules };
}

/** The file's text: one entry per line, so a diff of it reads. @rule 101 */
export function serializeHistory(doc) {
  const keys = Object.keys(doc.rules);
  const lines = [`{"version":${doc.version},"rules_sha":${JSON.stringify(doc.rules_sha)},"commits":${doc.commits},"rules":{`];
  keys.forEach((k, i) => {
    lines.push(`${JSON.stringify(k)}:[`);
    doc.rules[k].forEach((e, j) => lines.push(JSON.stringify(e) + (j < doc.rules[k].length - 1 ? "," : "")));
    lines.push("]" + (i < keys.length - 1 ? "," : ""));
  });
  lines.push("}}", "");
  return lines.join("\n");
}

/** A file's text read back: the doc, or null when it is not a history this code reads. @rule 101 */
export function readHistory(text) {
  try {
    const d = JSON.parse(text);
    if (d && d.version === HISTORY_VERSION && d.rules && typeof d.rules === "object" && !Array.isArray(d.rules)) return d;
  } catch { /* not JSON */ }
  return null;
}

/** The rule numbers whose entries differ between two docs, and how many commits each counts: for the message of a failed currency check. @rule 101 */
export function differingRules(a, b) {
  const out = [];
  for (const k of [...new Set([...Object.keys(a?.rules ?? {}), ...Object.keys(b?.rules ?? {})])].sort(num)) if (JSON.stringify(a?.rules?.[k] ?? null) !== JSON.stringify(b?.rules?.[k] ?? null)) out.push(k);
  return out;
}

/**
 * The currency check: is the committed file exactly what RULES.md's git log gives now? Returns a problem (a sentence that says how to fix it) or null.
 * `fileText` is the file's text or null when the game has none. @rule 101
 */
export function currencyProblem(generated, fileText, { required = false } = {}) {
  if (fileText == null) return required ? "rules-history.json is missing. It is generated from RULES.md's git log: run `node scripts/rule-history.mjs <game folder> --write` in the platform repo and commit the file." : null;
  if (serializeHistory(generated) === fileText) return null;
  const file = readHistory(fileText);
  if (!file) return "rules-history.json is not a version-1 rule history (it is generated: run `node scripts/rule-history.mjs <game folder> --write` and commit it).";
  const diff = differingRules(file, generated);
  return `rules-history.json is out of date with RULES.md's git log (${file.commits} commits recorded, ${generated.commits} in the log${file.rules_sha !== generated.rules_sha ? "; RULES.md has changed since it was written" : ""}${diff.length ? `; rules whose history differs: ${diff.slice(0, 12).join(", ")}${diff.length > 12 ? ", ..." : ""}` : ""}). It is generated: run \`node scripts/rule-history.mjs <game folder> --write\` after the change and commit the file.`;
}
