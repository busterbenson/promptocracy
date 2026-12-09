// ONE real newsletter generation against the live model, from a FIXTURE game state (no production data), capped in code. Not part of CI (it costs money and the model's words vary):
// the maker of a change to the newsletter prompt (src/lib/newsletter.js) runs it and reads the issue. The key is PROMPTOCRACY_MODEL_API_KEY, from the environment or ~/chalantbot/.env; it is
// passed to the caller as MODEL_API_KEY and is never printed, logged or written. The run stops before the call if its worst-case cost would pass the cap.
// Run: node tests/newsletter-live.mjs [--cap-usd 0.10] [--out file.txt]
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { scratchDir } from "./scratch.mjs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { ROOT } from "./lib.mjs";
import { MODEL, estimateTokens, personaText } from "../src/lib/gremlin.js";
import { NEWSLETTER_OUTPUT_TOKENS, NEWSLETTER_TIMEOUT_MS, cleanIssue, newsletterPrompt } from "../src/lib/newsletter.js";
import { costMicro } from "../src/lib/chat.js";

const argv = process.argv.slice(2);
const flag = (name, dflt = null) => { const i = argv.indexOf(`--${name}`); return i < 0 ? dflt : argv[i + 1]; };
const CAP = Number(flag("cap-usd", 0.1));
const loadKey = () => {
  if (process.env.PROMPTOCRACY_MODEL_API_KEY) return process.env.PROMPTOCRACY_MODEL_API_KEY;
  const f = join(homedir(), "chalantbot", ".env");
  if (!existsSync(f)) return "";
  const line = readFileSync(f, "utf8").split("\n").find((l) => l.startsWith("PROMPTOCRACY_MODEL_API_KEY="));
  return line ? line.slice("PROMPTOCRACY_MODEL_API_KEY=".length).trim().replace(/^["']|["']$/g, "") : "";
};
const KEY = loadKey();
if (!KEY) { console.error("No PROMPTOCRACY_MODEL_API_KEY (environment or ~/chalantbot/.env)."); process.exit(2); }

// a fixture: day 4 of a game, two earlier issues, last night's counted ballot and its History lines (all made up)
const recap = [
  { n: "P11", kind: "amend", title: "Eras end sooner", sentence: "A change to rule 402", outcome: "In the rules", result: { yes: 3, no: 1, didnt_vote: 0, passed: true }, by: { name: "Ana" } },
  { n: "P12", kind: "repeal", title: "No more flowers", sentence: "A repeal of rule 706", outcome: "Failed", result: { yes: 1, no: 3, didnt_vote: 0, passed: false }, by: { name: "Bo" } },
  { n: "P13", kind: "commission", title: null, sentence: "A commission W9 (A bog frog, 6 points)", outcome: "Approved", result: { yes: 2, no: 1, didnt_vote: 1, passed: true }, by: { name: "Cy" } },
];
const events = ["The Blob moved to 3N 2E.", "Bo (Cobalt) was bitten and has 2 of their hearts left.", "+10: Ana won the Era.", "A bog frog appeared at 1N 4E."];
const past = [
  { day: 2, text: "The Blob has opinions about the weather and none of them are kind. Two proposals sat on the ballot like pigeons on a wire, and one flew. Ana, who voted for more rules, is now the Champion of nothing in particular.\n\nTomorrow the Blob wanders again. Mind your hearts." },
  { day: 3, text: "Flowers, again. Bo wants them gone, which is the sort of thing a person says before the Moth eats his hat. The Blob was spotted near the water, looking smug in a way a Blob should not be able to manage.\n\nTomorrow: a frog, if the workshop has any sense. It never does." },
];
const req = newsletterPrompt({ persona: personaText(), masthead: "The Daily Gremlin", gameName: "Rickshaw Game 1", day: 4, recap, events, past });
const inTok = estimateTokens(req.system) + estimateTokens(req.messages[0].content);
const worst = costMicro(MODEL, { input_tokens: inTok * 1.5, output_tokens: NEWSLETTER_OUTPUT_TOKENS }) / 1e6;
if (worst > CAP) { console.error(`worst case $${worst.toFixed(4)} is over the cap $${CAP}; not calling.`); process.exit(3); }

const { build } = await import("esbuild");
const dir = scratchDir("promptocracy-newsletter-agent-");
await build({ entryPoints: [join(ROOT, "src/lib/agent.ts")], bundle: true, format: "esm", platform: "node", outfile: join(dir, "agent.mjs"), logLevel: "silent", loader: { ".json": "json" } });
const agent = await import(pathToFileURL(join(dir, "agent.mjs")).href);
const r = await agent.callModel({ MODEL_API_KEY: KEY }, { model: MODEL, system: req.system, messages: req.messages, maxTokens: NEWSLETTER_OUTPUT_TOKENS, timeoutMs: NEWSLETTER_TIMEOUT_MS, effort: "low" });
if (!r.ok) { console.error(`the call failed: ${r.code} ${r.reason}`); process.exit(1); }
const text = cleanIssue(r.text), cost = costMicro(MODEL, r.usage) / 1e6;
const out = `${text}\n\n--\n${text.length} characters, ${text.split(/\s+/).length} words; ${r.usage.input_tokens} in, ${r.usage.output_tokens} out; cost $${cost.toFixed(4)} (${MODEL}, ${r.ms} ms); the cap was $${CAP}\n`;
console.log(out);
if (flag("out")) writeFileSync(flag("out"), out);
