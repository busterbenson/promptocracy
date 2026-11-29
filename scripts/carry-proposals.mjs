#!/usr/bin/env node
// The operator's re-queue of passed proposals that were sent back (Buster, 2026-11-29: "passed proposals must never be returned; the night implements them with its
// best interpretation"). Each named proposal goes back from not_applied to passed, on the ballot it passed on, and the next night applies it first with no new vote
// (src/lib/carry.js). A new rule whose number is taken since takes the next free one, with the words as voted; each proposal gets one History line saying so.
// The database is the Worker's, so this calls its moderator route (bearer token, as grant-items.mjs does); it never touches D1 itself.
//
//   node scripts/carry-proposals.mjs <slug> <number...>            dry run (the default): what each would do, nothing written
//   node scripts/carry-proposals.mjs <slug> <number...> --apply    carry them (all or none)
//
// Environment (export from ~/chalantbot/.env first; never printed): PROMPTOCRACY_API (default https://promptocracy.us),
// PROMPTOCRACY_MODERATOR_TOKEN_<SLUG> (SLUG upper-cased, - as _).
import { pathToFileURL } from "node:url";

const envKey = (base, slug) => `${base}_${slug.toUpperCase().replace(/-/g, "_")}`;

/** The lines a plan prints, one per proposal. @rule 107.2 */
export function describe(plan) {
  return plan.items.map((i) => {
    if (!i.ok) return `P${i.number}: NOT carried. ${i.why}`;
    const num = i.renumber ? ` New rule ${i.renumber.from} becomes ${i.renumber.to} (${i.renumber.from} is taken ${i.renumber.why}); the words are as voted.` : "";
    return `P${i.number}: would go back to passed (ballot day ${i.day_ballot}) and be applied first tonight.${num}`;
  });
}

/** Asks the Worker; --apply posts. Returns {plan, result}. @rule 107.2 */
export async function run({ slug, api, token, numbers, apply, fetchFn = fetch }) {
  const base = `${api.replace(/\/$/, "")}/${slug}/api/moderator/carry`;
  const headers = { authorization: `Bearer ${token}`, "content-type": "application/json" };
  const get = await fetchFn(`${base}?${new URLSearchParams({ numbers: numbers.join(",") })}`, { headers, signal: AbortSignal.timeout(60000) });
  if (!get.ok) throw new Error(`GET carry: ${get.status} ${(await get.text()).slice(0, 300)}`);
  const plan = await get.json();
  if (!apply) return { plan, result: null };
  if (plan.items.some((i) => !i.ok)) return { plan, result: null, refused: true };
  const post = await fetchFn(base, { method: "POST", headers, body: JSON.stringify({ numbers, apply: true }), signal: AbortSignal.timeout(60000) });
  if (!post.ok) throw new Error(`POST carry: ${post.status} ${(await post.text()).slice(0, 300)}`);
  return { plan, result: await post.json() };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2), pos = args.filter((a) => !a.startsWith("--"));
  const [slug, ...rest] = pos, numbers = rest.map((x) => Number(x.replace(/^P/i, "")));
  if (!slug || !numbers.length || numbers.some((x) => !Number.isInteger(x) || x < 1)) { console.error("usage: carry-proposals.mjs <slug> <number...> [--apply]"); process.exit(2); }
  const token = process.env[envKey("PROMPTOCRACY_MODERATOR_TOKEN", slug)];
  if (!token) { console.error(`no ${envKey("PROMPTOCRACY_MODERATOR_TOKEN", slug)} in the environment`); process.exit(2); }
  const apply = args.includes("--apply") && !args.includes("--dry-run");
  try {
    const { plan, result, refused } = await run({ slug, api: process.env.PROMPTOCRACY_API || "https://promptocracy.us", token, numbers, apply });
    console.log(describe(plan).join("\n"));
    if (refused) { console.error("\nnothing carried: fix the lines marked NOT carried first."); process.exit(1); }
    if (result) console.log(`\ncarried: ${result.items.map((i) => `P${i.number}`).join(", ")}`);
    else console.log("\ndry run: nothing written. Run again with --apply to carry them.");
  } catch (e) { console.error(`carry-proposals: ${e.message}`); process.exit(1); }
}
