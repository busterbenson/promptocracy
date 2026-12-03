#!/usr/bin/env node
// The operator's follow-up for a passed proposal the night did not apply and that was landed afterwards by a commit to the game's rules (Buster, 2026-12-03: "whenever
// follow-ups happen on a night, let's make sure the items in the history tab reflect the most accurate state of how things turned out"). The proposal goes from
// not_applied to enacted, History says where and how it landed (rule, tag, one sentence on how it was interpreted), and every player gets one bell with the same words.
// The old reason it was not applied stays in History as history; the advice to propose it again does not. The database is the Worker's, so this calls its moderator
// route `landed` (bearer token, as carry-proposals.mjs does); it never touches D1 itself.
//
//   node scripts/landed-proposal.mjs --slug rickshaw-1 --number 51 --rule 111 --tag day-9.1 --note "<how it was interpreted>"            dry run (the default)
//   node scripts/landed-proposal.mjs --slug rickshaw-1 --number 51 --rule 111 --tag day-9.1 --note "<how it was interpreted>" --apply    write it
//
// --number may be a list (51,54) when they all landed as the same rule in the same tag; usually it is one proposal a call. The rule must be in the rules the Worker runs
// now (deploy the rules that hold it first). Environment (export from ~/chalantbot/.env first; never printed): PROMPTOCRACY_API (default https://promptocracy.us),
// PROMPTOCRACY_MODERATOR_TOKEN_<SLUG> (SLUG upper-cased, - as _).
import { pathToFileURL } from "node:url";

const envKey = (base, slug) => `${base}_${slug.toUpperCase().replace(/-/g, "_")}`;

/** The lines a plan prints, one per proposal. @rule 107.2 */
export function describe(plan) {
  return plan.items.map((i) => {
    if (!i.ok) return `P${i.number}: NOT landed. ${i.why}`;
    if (i.already) return `P${i.number}: already landed as rule ${i.rule} on ${i.tag}; nothing to do.`;
    const where = i.kind === "add" || i.kind === "move" ? `as rule ${i.rule}` : `in rule ${i.rule}`;
    return `P${i.number}: would land ${where} on ${i.tag}: not_applied becomes enacted, History keeps the old reason (${String(i.was ?? "none").slice(0, 80)}) and drops the advice to propose it again.`;
  });
}

/** Asks the Worker (a dry run); --apply posts again with apply: true when every line is fine. Returns {plan, result, refused?, noop?}. @rule 107.2 */
export async function run({ slug, api, token, numbers, rule, tag, note, apply, fetchFn = fetch }) {
  const url = `${api.replace(/\/$/, "")}/${slug}/api/moderator/landed`;
  const headers = { authorization: `Bearer ${token}`, "content-type": "application/json" };
  const post = async (extra) => {
    const res = await fetchFn(url, { method: "POST", headers, body: JSON.stringify({ numbers, rule, tag, note, ...extra }), signal: AbortSignal.timeout(60000) });
    if (!res.ok) throw new Error(`POST landed: ${res.status} ${(await res.text()).slice(0, 300)}`);
    return res.json();
  };
  const plan = await post({});
  if (!apply) return { plan, result: null };
  if (plan.items.some((i) => !i.ok)) return { plan, result: null, refused: true };
  if (plan.items.every((i) => i.already)) return { plan, result: null, noop: true };
  return { plan, result: await post({ apply: true }) };
}

/** The command line's flags: {slug, numbers, rule, tag, note, apply}, or null when something is missing. */
export function parseArgs(args) {
  const flag = (name) => { const i = args.indexOf(`--${name}`); return i >= 0 && i + 1 < args.length && !args[i + 1].startsWith("--") ? args[i + 1] : null; };
  const slug = flag("slug"), rule = flag("rule"), tag = flag("tag"), note = flag("note"), raw = flag("number");
  const numbers = raw ? raw.split(",").map((x) => Number(x.replace(/^P/i, ""))) : [];
  if (!slug || !rule || !tag || !note || !numbers.length || numbers.some((x) => !Number.isInteger(x) || x < 1)) return null;
  return { slug, numbers, rule, tag, note, apply: args.includes("--apply") && !args.includes("--dry-run") };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const a = parseArgs(process.argv.slice(2));
  if (!a) { console.error('usage: landed-proposal.mjs --slug <slug> --number <n[,n]> --rule <rule> --tag <tag> --note "<how it was interpreted>" [--apply]'); process.exit(2); }
  const token = process.env[envKey("PROMPTOCRACY_MODERATOR_TOKEN", a.slug)];
  if (!token) { console.error(`no ${envKey("PROMPTOCRACY_MODERATOR_TOKEN", a.slug)} in the environment`); process.exit(2); }
  try {
    const { plan, result, refused, noop } = await run({ ...a, api: process.env.PROMPTOCRACY_API || "https://promptocracy.us", token });
    console.log(describe(plan).join("\n"));
    if (refused) { console.error("\nnothing landed: fix the lines marked NOT landed first."); process.exit(1); }
    if (noop) console.log("\nnothing to do: every proposal already landed this way.");
    else if (result) console.log(`\nlanded: ${result.items.map((i) => `P${i.number}`).join(", ")}`);
    else console.log("\ndry run: nothing written. Run again with --apply to write it.");
  } catch (e) { console.error(`landed-proposal: ${e.message}`); process.exit(1); }
}
