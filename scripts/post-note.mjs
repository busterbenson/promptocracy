#!/usr/bin/env node
// Chalant's post on the Notes page (rule 805.1): a note, or a comment under a note. The site stores the post, so this calls its moderator route (bearer token, as
// scripts/keep-newest-drawings.mjs and moderator/process-day.mjs do); it never touches D1. The midnight lock does not stop it (Chalant works at night).
//
//   node scripts/post-note.mjs <slug> [--note N] --body "..."            dry run (the default; --dry-run says the same): prints what it would post and where, calls nothing
//   node scripts/post-note.mjs <slug> [--note N] --body "..." --apply     posts it
//
// --note N makes it a comment under note N; without it, a new note. The body is 1 to 2000 characters after trimming: an empty one or a longer one is refused BEFORE any call.
// Environment (export them from ~/chalantbot/.env first, e.g. `set -a; . ~/chalantbot/.env; set +a`; never printed): PROMPTOCRACY_API (default https://promptocracy.us),
// PROMPTOCRACY_MODERATOR_TOKEN_<SLUG> (SLUG upper-cased, - as _). Exit 0 done (or dry run), 1 the site refused or could not be reached, 2 bad usage.
import { pathToFileURL } from "node:url";

export const BODY_MAX = 2000;   // the notes table's CHECK (migration 0032) and readPost's limit
const envKey = (base, slug) => `${base}_${slug.toUpperCase().replace(/-/g, "_")}`;

/** The post as it would go, or {error}: the body trimmed (as the route trims it), 1..2000 characters, the note a whole number above 0. @rule 805.1 */
export function plan({ slug, note, body }) {
  if (!/^[a-z0-9][a-z0-9-]*$/i.test(String(slug ?? ""))) return { error: `"${slug}" is not a game slug.` };   // it goes into the URL the token is sent to
  const text = String(body ?? "").replace(/\r\n?/g, "\n").trim();
  if (!text) return { error: "The body is empty: write something to post." };
  if (text.length > BODY_MAX) return { error: `The body is ${text.length} characters; a post is at most ${BODY_MAX}.` };
  let parent = null;
  if (note !== undefined) {
    if (!/^\d{1,9}$/.test(String(note)) || Number(note) < 1) return { error: `--note must be a note's id (a whole number above 0), not "${note}".` };
    parent = Number(note);
  }
  return { slug, parent, text, payload: { body: text, ...(parent === null ? {} : { note: parent }) } };
}

/** What a dry run prints: where, as whom, how long, the words. @rule 805.1 */
export function describe(p) {
  return `would post as Chalant, ${p.parent === null ? "a new note" : `a comment under note ${p.parent}`}, in ${p.slug} (${p.text.length} characters):\n\n${p.text}`;
}

/** Posts through the moderator route. Returns the new post's id. @rule 805.1 */
export async function post({ slug, api, token, payload, fetchFn = fetch }) {
  const r = await fetchFn(`${api.replace(/\/$/, "")}/${slug}/api/moderator/notes`, {
    method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify(payload), signal: AbortSignal.timeout(30000),
  });
  let data = null;
  try { data = await r.json(); } catch {}
  if (!r.ok || !data?.ok) throw new Error(`${r.status} ${data?.error ?? "no reason given"}`);
  return data.id;
}

/** Reads argv: the slug, --note N, --body "...", --apply / --dry-run. A flag that takes a value and gets none is a usage error. */
export function parseArgs(argv) {
  const o = { apply: false, dry: false };
  const rest = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--apply") o.apply = true;
    else if (a === "--dry-run") o.dry = true;
    else if (a === "--note" || a === "--body") {
      if (i + 1 >= argv.length) return { error: `${a} needs a value` };
      o[a.slice(2)] = argv[++i];
    } else if (a.startsWith("--")) return { error: `unknown option ${a}` };
    else rest.push(a);
  }
  if (rest.length !== 1) return { error: "give exactly one game slug" };
  return { ...o, slug: rest[0], apply: o.apply && !o.dry };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const usage = (m) => { console.error(`post-note: ${m}\nusage: post-note.mjs <slug> [--note N] --body "..." [--apply]`); process.exit(2); };
  const a = parseArgs(process.argv.slice(2));
  if (a.error) usage(a.error);
  if (a.body === undefined) usage("--body is required");
  const p = plan({ slug: a.slug, note: a.note, body: a.body });
  if (p.error) usage(p.error);   // refused before any call, and before the token is read
  if (!a.apply) { console.log(`${describe(p)}\n\ndry run: nothing posted. Run again with --apply to post it.`); process.exit(0); }
  const token = process.env[envKey("PROMPTOCRACY_MODERATOR_TOKEN", a.slug)];
  if (!token) usage(`no ${envKey("PROMPTOCRACY_MODERATOR_TOKEN", a.slug)} in the environment`);
  try {
    const id = await post({ slug: a.slug, api: process.env.PROMPTOCRACY_API || "https://promptocracy.us", token, payload: p.payload });
    console.log(p.parent === null ? `posted note ${id}` : `posted comment ${id} under note ${p.parent}`);
  } catch (e) { console.error(`post-note: ${e.message}`); process.exit(1); }
}
