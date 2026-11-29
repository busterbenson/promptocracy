#!/usr/bin/env node
// Posts one plain sentence to a game's History as the moderator, for a change no vote made (an operator's commit to the game's rules). Calls the moderator
// route `notice` (bearer token, as carry-proposals.mjs does); it never touches D1 itself. Posting the same sentence twice on one day writes it once.
//
//   node scripts/moderator-notice.mjs <slug> "<sentence>"            dry run (the default): prints what would be posted
//   node scripts/moderator-notice.mjs <slug> "<sentence>" --apply    post it
//
// Environment (export from ~/chalantbot/.env first; never printed): PROMPTOCRACY_API (default https://promptocracy.us), PROMPTOCRACY_MODERATOR_TOKEN_<SLUG>.
import { pathToFileURL } from "node:url";

const envKey = (base, slug) => `${base}_${slug.toUpperCase().replace(/-/g, "_")}`;

/** Posts the notice. @rule 107.2 */
export async function run({ slug, api, token, body, fetchFn = fetch }) {
  const res = await fetchFn(`${api.replace(/\/$/, "")}/${slug}/api/moderator/notice`, {
    method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify({ body }), signal: AbortSignal.timeout(60000),
  });
  if (!res.ok) throw new Error(`POST notice: ${res.status} ${(await res.text()).slice(0, 300)}`);
  return res.json();
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2), pos = args.filter((a) => !a.startsWith("--"));
  const [slug, body] = pos;
  if (!slug || !body || pos.length !== 2) { console.error('usage: moderator-notice.mjs <slug> "<sentence>" [--apply]'); process.exit(2); }
  if (!args.includes("--apply")) { console.log(`would post to ${slug}'s History: ${body}\n\ndry run: nothing written. Run again with --apply to post it.`); process.exit(0); }
  const token = process.env[envKey("PROMPTOCRACY_MODERATOR_TOKEN", slug)];
  if (!token) { console.error(`no ${envKey("PROMPTOCRACY_MODERATOR_TOKEN", slug)} in the environment`); process.exit(2); }
  try { console.log(`posted: ${(await run({ slug, api: process.env.PROMPTOCRACY_API || "https://promptocracy.us", token, body })).text}`); }
  catch (e) { console.error(`moderator-notice: ${e.message}`); process.exit(1); }
}
