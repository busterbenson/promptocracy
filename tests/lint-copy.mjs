// The UI-copy lint (scripts/lint-copy.mjs): it flags Title Case and the helper-text patterns, it stays quiet on sentence case, game words, ids and
// comments, and the repo's own public/ passes it (apart from the baseline). Plain node. Run: node tests/lint-copy.mjs
import { ALLOWED, key, lintAll, lintSource, titleCaseWords } from "../scripts/lint-copy.mjs";

let bad = 0;
const check = (name, ok, detail = "") => { console.log((ok ? "ok    " : "FAIL  ") + name + (ok || !detail ? "" : `  -> ${detail}`)); if (!ok) bad++; };
const flags = (src) => lintSource(src, "t.html").map((f) => f.rule);

check("Title Case in a button is flagged, and the message says the sentence-case text", (() => { const f = lintSource('<button>Lock It In</button>', "t.html"); return f.length === 1 && f[0].rule === "title-case" && f[0].message.includes('"Lock it in"'); })());
check("Title Case in an aria-label and in a quoted phrase is flagged", flags('<button aria-label="Close This Card">x</button>').length === 1 && flags('const t = ["tab", "Your Stuff"];').length === 1);
check("sentence case passes", flags('<button>Lock it in</button><h2 title="Open the rule">Open in new tab</h2>').length === 0);
check("game words and tab names keep their capital", flags('<button>Open in Workshop</button><button>Message Gremlin</button><h2>Name the Era</h2>').length === 0 && ["Gremlin", "Rickshaw", "Chalant", "Era", "Workshop", "Rulebook", "Summary", "Notes", "History", "Yours"].every((w) => ALLOWED.has(w)));
check("ids, acronyms, camel-case words and a new sentence are not Title Case", titleCaseWords("Vote on P13").length === 0 && titleCaseWords("Day 5 ballot W3").length === 0 && titleCaseWords("The board needs JavaScript. The tiles are listed below.").length === 0 && titleCaseWords("Join AI chat").length === 0);
check("a single word and a long sentence are left alone", titleCaseWords("Comment").length === 0 && titleCaseWords("It takes effect the night it passes and Both proposals are applied in order, and a rule").length === 0);
check("interpolated names are not read as copy", flags("`<h2>Era ${esc(e.n)} · ${esc(e.name)}</h2>`").length === 0);
check("comments are not copy", flags("// Open The Door\n/* Lock It In */\n<!-- Lock It In -->\nx = 1; // Lock It In").length === 0);
for (const [s, what] of [["<p>+10 if it passes</p>", "a reward reminder"], ["<p>Log in to vote</p>", "a log-in nudge"], ["<h3>How this works</h3>", "a how-this-works aside"], ["<p>One proposal a day</p>", "a restated rule"], ["<p>Tip: press P</p>", "a Tip: line"]])
  check(`helper text is flagged: ${what}`, flags(s).includes("helper-text") && lintSource(s, "t.html").every((f) => /Instead: /.test(f.message) || f.rule !== "helper-text"));
check("a rule pill and a disabled reason are not helper text", flags('<button disabled>Lock it in</button><span class="why">Needs a draft</span>').length === 0);
const { fresh, stale } = lintAll();
check("public/ passes: nothing new beyond the baseline, no stale baseline line", fresh.length === 0 && stale.length === 0, fresh.map((f) => `${f.file}:${f.line} ${key(f)}`).concat(stale).join("; "));
const base = JSON.parse((await import("node:fs")).readFileSync(new URL("../scripts/lint-copy.baseline.json", import.meta.url), "utf8")).allowed;
check("the baseline is only a list of lines that exist (no duplicates)", new Set(base).size === base.length);
process.exit(bad ? 1 : 0);
