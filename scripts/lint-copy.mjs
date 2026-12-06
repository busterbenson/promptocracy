// UI-copy lint. Run by npm test and the fast CI job:  node scripts/lint-copy.mjs
// Reads the words a player can see in public/**/*.html and public/js/**/*.js (text between tags, aria-label / title / placeholder / alt, and quoted
// phrases of two or more words) and fails on two things AGENTS.md already bans in prose:
//   1. Title Case where sentence case is meant (Buster's standing rule: headers, buttons and links are sentence case).
//   2. Helper text a regex can see (hard rule 4): "+N if it passes", "log in to", "How this works", "One proposal a day", "Tip:".
// It is deliberately narrow: a false positive that blocks a PR costs more than a miss. Every failure says what to do instead.
// Old occurrences that are a judgment call live in scripts/lint-copy.baseline.json (new ones fail, the listed ones pass); a baseline line that no
// longer matches anything fails too, so the list only shrinks.
import { readFileSync, readdirSync, statSync, existsSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const BASELINE = join(ROOT, "scripts/lint-copy.baseline.json");

// Words that keep their capital in the middle of a phrase: game words and proper names (AGENTS.md vocabulary, the tab names, rule titles).
// Players' names, ticket and rule ids (P13, W3, 402.1) come from data, not source. Add a word only when the game, not the code, capitalises it.
export const ALLOWED = new Set([
  "Gremlin", "Starling", "Chalant", "Rickshaw", "Promptocracy",   // the agents, the game and the platform
  "Era", "Eras", "Ghost", "Ghosts", "King", "Blob", "Crow",       // game words (rule 404.3 "King of Ghosts", creatures)
  "Summary", "Rulebook", "Workshop", "Notes", "History", "Yours", // the tab names
]);

// Helper-text patterns (hard rule 4). Each carries what to do instead, because the message is what the next agent reads.
const BANNED = [
  [/\+\s?[0-9N]+\s*(?:points?\s+)?if (?:it|this) (?:passes|is enacted|is approved)/i, "a reward reminder ('+10 if it passes')", "show the price as data next to the control, or point at the rule with a rule pill; do not explain the reward"],
  [/\blog ?in to\b/i, "a 'log in to ...' nudge", "show the control disabled with the reason beside it ('Join the game to vote'), or show nothing; a visitor needs no instruction"],
  [/\bhow this works\b/i, "a 'how this works' aside", "delete it; if it matters to play it is a rule, so point at it with a rule pill"],
  [/\bone proposal a day\b/i, "a restated rule ('One proposal a day')", "delete it; the rule pill says it, and a disabled control carries its own reason"],
  [/\btip:/i, "a 'Tip:' hint line", "delete it; hints are helper text, and what matters to play is a rule with a pill"],
];

/** Source with comments blanked (line numbers kept): /* *\/ blocks, <!-- -->, full-line // and trailing ` // ` comments. */
export function stripComments(src) {
  const blank = (m) => m.replace(/[^\n]/g, " ");
  return src.replace(/\/\*[\s\S]*?\*\//g, blank).replace(/<!--[\s\S]*?-->/g, blank)
    .split("\n").map((ln) => (/^\s*\/\//.test(ln) ? "" : ln.replace(/\s\/\/\s.*$/, ""))).join("\n");
}

const INTERP = /\$\{[^}]*\}/g;
const clean = (t) => t.replace(INTERP, "§").replace(/&[a-z]+;|&#\d+;/gi, " ").replace(/\s+/g, " ").trim();

/** Every visible phrase in a source: [{ text, line }]. */
export function phrases(src) {
  const code = stripComments(src);
  const out = [];
  const lineOf = (i) => code.slice(0, i).split("\n").length;
  const add = (raw, i) => { const text = clean(raw); if (/[A-Za-z]{2}/.test(text)) out.push({ text, line: lineOf(i) }); };
  for (const m of code.matchAll(/>([^<>`{}\n]*(?:\$\{[^}\n]*\}[^<>`{}\n]*)*)</g)) add(m[1], m.index);                  // text between tags
  for (const m of code.matchAll(/\b(?:aria-label|title|placeholder|alt)="([^"\n]*)"/g)) add(m[1], m.index);            // attributes a reader sees or hears
  // a quoted phrase in code: the opening quote follows punctuation, the closing one precedes it, so a stray quote elsewhere cannot pair up
  for (const m of code.matchAll(/(?<=^|[\[(,:=?{]\s*)(["'])((?:(?!\1)[^\\\n$<>{}=])+)\1(?=\s*(?:$|[,)\]:;?}]))/gm)) {
    if (/^[A-Z]/.test(m[2]) && m[2].trim().split(/\s+/).length >= 2) add(m[2], m.index);
  }
  return out;
}

/** The words after the first that keep a capital without being allowed: Title Case in a short label, not a sentence's proper nouns. */
export function titleCaseWords(text) {
  const w = text.split(" ");
  if (w.length < 2 || w.length > 8 || !/^[A-Z]/.test(w[0])) return [];
  const bad = [];
  for (let i = 1; i < w.length; i++) {
    if (/[.!?:]$/.test(w[i - 1])) continue;                                   // a new sentence starts with a capital
    const word = w[i].replace(/^[("'“]+|[)"'”.,;:!?…→]+$/g, "");
    if (/^[A-Z][a-z]+$/.test(word) && !ALLOWED.has(word)) bad.push(word);      // P13, W3, JavaScript and ALL CAPS are not Title Case
  }
  return bad;
}

export function lintSource(src, file = "") {
  const found = [];
  for (const { text, line } of phrases(src)) {
    const bad = titleCaseWords(text);
    if (bad.length) found.push({ file, line, text, rule: "title-case", message: `Title Case ("${bad.join('", "')}") in "${text}". Use sentence case ("${text.split(" ").map((x, i) => (i && bad.includes(x.replace(/[^A-Za-z]/g, "")) ? x.toLowerCase() : x)).join(" ")}"), or if the game itself capitalises the word, add it to ALLOWED in scripts/lint-copy.mjs with a comment saying why.` });
  }
  const code = stripComments(src).split("\n");
  code.forEach((ln, i) => {
    for (const [re, what, instead] of BANNED) if (re.test(ln)) found.push({ file, line: i + 1, text: ln.trim().slice(0, 120), rule: "helper-text", message: `${what}: AGENTS.md hard rule 4 (no helper text). Instead: ${instead}.` });
  });
  return found;
}

export function sourceFiles(dir = join(ROOT, "public")) {
  const out = [];
  for (const name of readdirSync(dir).sort()) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) { if (name !== "portraits" && name !== "node_modules") out.push(...sourceFiles(p)); continue; }
    if (/\.(html|js)$/.test(name) && name !== "pieces-data.js") out.push(p);   // pieces-data.js is generated (scripts/build-pieces-data.mjs)
  }
  return out;
}

/** A baseline entry is "<file> | <rule> | <text>": no line number, so an edit above it does not break it. */
export const key = (f) => `${f.file} | ${f.rule} | ${f.text}`;

export function lintAll({ files = sourceFiles(), baseline = existsSync(BASELINE) ? JSON.parse(readFileSync(BASELINE, "utf8")).allowed : [] } = {}) {
  const all = files.flatMap((p) => lintSource(readFileSync(p, "utf8"), relative(ROOT, p)));
  const allowed = new Set(baseline);
  const fresh = all.filter((f) => !allowed.has(key(f)));
  const used = new Set(all.map(key));
  const stale = baseline.filter((b) => !used.has(b));
  return { all, fresh, stale };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { all, fresh, stale } = lintAll();
  for (const f of fresh) console.log(`FAIL  ${f.file}:${f.line}  [${f.rule}]  ${f.message}`);
  for (const b of stale) console.log(`FAIL  scripts/lint-copy.baseline.json lists a line that is gone: ${b}  -> delete it from the baseline.`);
  console.log(`lint-copy: ${all.length} finding(s), ${all.length - fresh.length} in the baseline, ${fresh.length} new, ${stale.length} stale baseline line(s)`);
  process.exit(fresh.length || stale.length ? 1 : 0);
}
