#!/usr/bin/env node
// The operator's replay of a past night's board that never ran (rule 107.6: a night whose board code failed past its deadline ends with no board changes, and
// days.board_at stays empty). The Worker runs that night's board once, now, with the same code the midnight run uses, and writes one History line first.
// The database is the Worker's, so this calls its moderator route `replay-board` (bearer token, as carry-proposals.mjs does); it never touches D1 itself.
//
//   node scripts/replay-board.mjs <slug> <day>            dry run (the default): the night's board_at, whether it can run, how many statements it would apply
//   node scripts/replay-board.mjs <slug> <day> --apply    run it (a night whose board already ran is refused, 409)
//
// Environment (export from ~/chalantbot/.env first; never printed): PROMPTOCRACY_API (default https://promptocracy.us),
// PROMPTOCRACY_MODERATOR_TOKEN_<SLUG> (SLUG upper-cased, - as _).
import { pathToFileURL } from "node:url";

const envKey = (base, slug) => `${base}_${slug.toUpperCase().replace(/-/g, "_")}`;

/** The lines a plan prints. @rule 107.6 */
export function describe(plan) {
  const lines = [`night ${plan.day}: board_at is ${plan.board_at ?? "empty"}; the game is on day ${plan.game_day}.`];
  lines.push(plan.can_run ? `would run night ${plan.day}'s board now: ${plan.statements} statements, after one History line ("Night ${plan.day}'s board didn't run on time. The moderator ran it now.").` : `NOT run: ${plan.problem}`);
  return lines;
}

/** Asks the Worker; --apply posts. Returns {plan, result}. @rule 107.6 */
export async function run({ slug, api, token, day, apply, fetchFn = fetch }) {
  const base = `${api.replace(/\/$/, "")}/${slug}/api/moderator/replay-board`;
  const headers = { authorization: `Bearer ${token}`, "content-type": "application/json" };
  const get = await fetchFn(`${base}?${new URLSearchParams({ day: String(day) })}`, { headers, signal: AbortSignal.timeout(60000) });
  if (!get.ok) throw new Error(`GET replay-board: ${get.status} ${(await get.text()).slice(0, 300)}`);
  const plan = await get.json();
  if (!apply) return { plan, result: null };
  if (!plan.can_run) return { plan, result: null, refused: true };
  const post = await fetchFn(base, { method: "POST", headers, body: JSON.stringify({ day }), signal: AbortSignal.timeout(120000) });
  if (!post.ok) throw new Error(`POST replay-board: ${post.status} ${(await post.text()).slice(0, 500)}`);
  return { plan, result: await post.json() };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2), pos = args.filter((a) => !a.startsWith("--"));
  const [slug, rawDay] = pos, day = Number(rawDay);
  if (!slug || pos.length !== 2 || !Number.isInteger(day) || day < 1) { console.error("usage: replay-board.mjs <slug> <day> [--apply]"); process.exit(2); }
  const token = process.env[envKey("PROMPTOCRACY_MODERATOR_TOKEN", slug)];
  if (!token) { console.error(`no ${envKey("PROMPTOCRACY_MODERATOR_TOKEN", slug)} in the environment`); process.exit(2); }
  const apply = args.includes("--apply") && !args.includes("--dry-run");
  try {
    const { plan, result, refused } = await run({ slug, api: process.env.PROMPTOCRACY_API || "https://promptocracy.us", token, day, apply });
    console.log(describe(plan).join("\n"));
    if (refused) { console.error("\nnothing run: the plan above says why."); process.exit(1); }
    if (result) console.log(`\nran night ${result.day}'s board (${result.statements} statements). History:\n${result.history.map((h) => `  - ${h}`).join("\n")}`);
    else console.log("\ndry run: nothing written. Run again with --apply to run it.");
  } catch (e) { console.error(`replay-board: ${e.message}`); process.exit(1); }
}
