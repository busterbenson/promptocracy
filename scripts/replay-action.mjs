#!/usr/bin/env node
// The operator's replay of ONE logged player action under the CURRENT rules (a moderator ruling). A strike that the rules of the day could not carry out (it was logged, the player's punch was spent, nothing
// happened) is applied again, once, under today's rules: the Worker runs the rules' afterAction for it with the player placed where they stood when they acted (their newest move line in History before the action; refused if none) and everyone else where they are now, writes one History line first, and spends no
// new punch (the replay is not a strike line, so it is not counted for any once-a-day limit). The action is named by its History id; --list finds it. The database is the Worker's, so this calls its
// moderator route `replay-action` (bearer token, as grant-items.mjs does); it never touches D1 itself. A second --apply on the same action is refused (409).
//
//   node scripts/replay-action.mjs <slug> --list <player>                  a player's recent logged strikes and their ids (reads only)
//   node scripts/replay-action.mjs <slug> --action <id>                    dry run (the default): who, what, and the effects today's rules would give
//   node scripts/replay-action.mjs <slug> --action <id> --apply            apply it once
//
// Environment (export from ~/chalantbot/.env first; never printed): PROMPTOCRACY_API (default https://promptocracy.us),
// PROMPTOCRACY_MODERATOR_TOKEN_<SLUG> (SLUG upper-cased, - as _).
import { pathToFileURL } from "node:url";

const envKey = (base, slug) => `${base}_${slug.toUpperCase().replace(/-/g, "_")}`;

/** The one line for an effect of the plan. @rule 601.3 */
const effectLine = (e) => e.type === "hurt" ? `the creature loses ${e.hearts} heart${e.hearts === 1 ? "" : "s"}` : e.type === "points" ? `${e.name ?? e.player} gets ${e.delta} points (${e.reason})` : e.type === "hurtPlayer" ? `${e.name ?? e.player} loses ${e.hearts} heart${e.hearts === 1 ? "" : "s"}` : JSON.stringify(e);

/** The lines a plan (or a list) prints. @rule 601.3 */
export function describe(plan) {
  if (plan.actions) return plan.actions.length ? plan.actions.map((a) => `${a.id}: day ${a.day}, ${a.by} ${a.kind} ${a.target} (${a.at})${a.already_replayed ? " [already replayed]" : ""}`) : [`${plan.player} has no logged strikes.`];
  const a = plan.action, lines = [`action ${a.id}: ${a.by} ${a.kind} ${a.target}, logged ${a.at} (day ${a.day}).`, `acting: ${plan.acting}`];
  lines.push(plan.effects.length ? "effects under today's rules:" : "effects under today's rules: none.", ...plan.effects.map((e) => `  - ${effectLine(e)}`));
  lines.push(plan.already_replayed ? "ALREADY replayed: it cannot be applied again." : plan.can_apply ? `would apply it now after one History line: "${plan.line}"` : `NOT applied: ${plan.problem}`);
  return lines;
}

/** Asks the Worker; --apply posts. Returns {plan, result, refused}. @rule 601.3 */
export async function run({ slug, api, token, action, list, apply, fetchFn = fetch }) {
  const base = `${api.replace(/\/$/, "")}/${slug}/api/moderator/replay-action`;
  const headers = { authorization: `Bearer ${token}`, "content-type": "application/json" };
  const get = await fetchFn(`${base}?${new URLSearchParams(list ? { list } : { action: String(action) })}`, { headers, signal: AbortSignal.timeout(60000) });
  if (!get.ok) throw new Error(`GET replay-action: ${get.status} ${(await get.text()).slice(0, 300)}`);
  const plan = await get.json();
  if (list || !apply) return { plan, result: null };
  if (!plan.can_apply) return { plan, result: null, refused: true };
  const post = await fetchFn(base, { method: "POST", headers, body: JSON.stringify({ action: Number(action), seen_event: plan.seen_event }), signal: AbortSignal.timeout(60000) });
  if (!post.ok) throw new Error(`POST replay-action: ${post.status} ${(await post.text()).slice(0, 500)}`);
  return { plan, result: await post.json() };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2), pos = [];
  let action = null, list = null;
  for (let i = 0; i < args.length; i++) { if (args[i] === "--action") action = args[++i]; else if (args[i] === "--list") list = args[++i]; else if (!args[i].startsWith("--")) pos.push(args[i]); }
  const [slug] = pos;
  if (!slug || pos.length !== 1 || (!list && !/^\d{1,9}$/.test(action ?? "")) || (list && action)) { console.error("usage: replay-action.mjs <slug> (--list <player> | --action <id> [--apply])"); process.exit(2); }
  const token = process.env[envKey("PROMPTOCRACY_MODERATOR_TOKEN", slug)];
  if (!token) { console.error(`no ${envKey("PROMPTOCRACY_MODERATOR_TOKEN", slug)} in the environment`); process.exit(2); }
  const apply = args.includes("--apply") && !args.includes("--dry-run");
  try {
    const { plan, result, refused } = await run({ slug, api: process.env.PROMPTOCRACY_API || "https://promptocracy.us", token, action, list, apply });
    console.log(describe(plan).join("\n"));
    if (refused) { console.error("\nnothing applied: the plan above says why."); process.exit(1); }
    if (result) console.log(`\napplied. History:\n${result.history.map((h) => `  - ${h}`).join("\n")}`);
    else if (!list) console.log("\ndry run: nothing written. Run again with --apply to apply it.");
  } catch (e) { console.error(`replay-action: ${e.message}`); process.exit(1); }
}
