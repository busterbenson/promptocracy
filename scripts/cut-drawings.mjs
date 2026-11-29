#!/usr/bin/env node
// One-time operator pass for rule 801.5: cut the drawings made before every drawing was cut when it is drawn. Every drawing is cut with the one
// shared cutter (public/js/cutout.js); the original, its hash and every catalog.json are never written. A cut is a sibling object and an art_cuts
// row (migration 0031), so --undo takes them away again and the views fall back to the original. The database and the bucket are the Worker's, so this
// calls its moderator routes (bearer token, as keep-newest-drawings.mjs does); it never touches D1 or R2 itself.
//
//   node scripts/cut-drawings.mjs <slug> [<slug>...]                     dry run (the default): counts per game and kind, what would be cut, and the
//                                                                       state each would end in (the cut is run here, on the public originals, and writes nothing)
//   node scripts/cut-drawings.mjs <slug> --apply [--include-drafts]      cut every drawing that has no cut, 10 a request; a second run lists nothing to cut
//   node scripts/cut-drawings.mjs <slug> --undo [--include-drafts]       remove the cuts
//   node scripts/cut-drawings.mjs <slug> --stances                       dry run for a new floor-ellipse fit: for each stored cut the catalog names, the stance
//                                                                       the board has now (version 1's fit) and the one the new fit gives, and which would change
//
// After a change to the floor-ellipse fit, CUT_VERSION (public/js/cutout.js) is bumped; every stored cut then counts as not cut, so the plain
// `--apply` run above re-cuts every drawing with the new fit. The views stand the drawing by the browser's fit until its cut is stored again.
//
// --include-drafts also covers the newest drawing of each entry of an open Draft (the owner sees it in the Workshop). A tile is never cut.
// Environment (export from ~/chalantbot/.env first, e.g. `set -a; . ~/chalantbot/.env; set +a`; never printed): PROMPTOCRACY_API (default
// https://promptocracy.us), PROMPTOCRACY_MODERATOR_TOKEN_<SLUG> (SLUG upper-cased, - as _).
import { pathToFileURL } from "node:url";

const envKey = (base, slug) => `${base}_${slug.toUpperCase().replace(/-/g, "_")}`;
const BATCH = 10, UNDO_BATCH = 50;
const tally = (rows, f) => rows.reduce((o, r) => { const k = f(r); o[k] = (o[k] ?? 0) + 1; return o; }, {});
const fmt = (o) => Object.entries(o).sort().map(([k, v]) => `${k} ${v}`).join(", ") || "none";

/** What a game's listing says, as lines: counts per kind, what is cut already (by state), what is left. @rule 801.5 */
export function describe(slug, drawings, predicted = null) {
  const todo = drawings.filter((d) => d.cut === null || d.cut === "error");
  const lines = [`${slug}: ${drawings.length} drawings (${fmt(tally(drawings, (d) => d.kind ?? "unknown"))})`];
  lines.push(`  already cut: ${drawings.length - todo.length}${drawings.length - todo.length ? ` (${fmt(tally(drawings.filter((d) => !todo.includes(d)), (d) => d.cut))})` : ""}`);
  lines.push(`  to cut: ${todo.length} (${fmt(tally(todo, (d) => d.kind ?? "unknown"))})`);
  if (predicted) {
    lines.push(`  would end: ${fmt(tally(todo, (d) => predicted.get(d.hash) ?? "not fetched"))}`);
    for (const d of todo) { const s = predicted.get(d.hash); if (s && s !== "done") lines.push(`    ${s}: ${d.entry}${d.ticket ? ` (${d.ticket})` : ""} ${d.hash.slice(0, 8)}`); }
  }
  return lines;
}

/** Asks the Worker; --apply posts the cuts, --undo posts the removals. Returns {drawings, todo, cut, removed, after}. @rule 801.5 */
export async function run({ slug, api, token, apply = false, undo = false, drafts = false, predict = null, fetchFn = fetch }) {
  const base = `${api.replace(/\/$/, "")}/${slug}`;
  const call = async (path, method, body) => {
    const r = await fetchFn(`${base}/api/moderator/${path}`, { method, headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(120000) });
    if (!r.ok) throw new Error(`${method} ${path}: ${r.status}`);
    return r.json();
  };
  const list = async () => (await call(`uncut-drawings${drafts ? "?drafts=1" : ""}`, "GET")).drawings;
  // Before the Worker that has these routes is deployed, a dry run still works from the public catalog (the drawings catalog.json names; the
  // ones saved on tickets and the drafts are not public, so they are not counted). --apply and --undo need the routes.
  let drawings, fallback = false;
  try { drawings = await list(); }
  catch (e) {
    if (apply || undo || !/: 404$/.test(e.message)) throw e;
    const r = await fetchFn(`${base}/api/catalog`, { signal: AbortSignal.timeout(60000) });
    if (!r.ok) throw new Error(`GET catalog: ${r.status}`);
    const seen = new Set();
    drawings = ((await r.json()).entries ?? []).flatMap((e) => (e.art?.saved ?? []).map((d) => ({ hash: d.key, kind: e.kind ?? null, entry: e.id ?? e.name, ticket: null, source: "catalog", cut: null })))
      .filter((d) => /^[0-9a-f]{64}$/.test(d.hash) && d.kind !== "tile" && !seen.has(d.hash) && seen.add(d.hash));
    fallback = true;
  }
  const todo = drawings.filter((d) => d.cut === null || d.cut === "error"), out = { drawings, todo, cut: null, removed: null, after: null, predicted: null, fallback };
  if (undo) {
    const have = drawings.filter((d) => d.cut !== null).map((d) => d.hash);
    out.removed = 0;
    for (let i = 0; i < have.length; i += UNDO_BATCH) out.removed += (await call("uncut-drawings", "POST", { hashes: have.slice(i, i + UNDO_BATCH) })).removed;
    out.after = await list();
  } else if (apply) {
    out.cut = [];
    for (let i = 0; i < todo.length; i += BATCH) out.cut.push(...(await call("cut-drawings", "POST", { hashes: todo.slice(i, i + BATCH).map((d) => d.hash), drafts })).cut);
    out.after = await list();
  } else if (predict) out.predicted = await predict(todo, base);
  return out;
}

/** Dry-run prediction: the same cut, run here on the originals the site serves publicly (a private draft is not fetched). @rule 801.5 */
export async function predictLocally(todo, base, fetchFn = fetch) {
  const { cutBytes } = await import("../src/lib/art-cut.js");
  const out = new Map();
  for (const d of todo) {
    try {
      const r = await fetchFn(`${base}/art/${d.hash}`, { signal: AbortSignal.timeout(60000) });
      if (r.ok) out.set(d.hash, cutBytes(new Uint8Array(await r.arrayBuffer()), d.kind).state);
    } catch { /* not fetched: the line says so */ }
  }
  return out;
}

/** Dry run for a new floor-ellipse fit: the stored cut of each public drawing, fitted both ways (the old fit is floorEllipse with `reach` off). Writes nothing. @rule 801.2 */
export async function stanceChanges(slug, api, fetchFn = fetch) {
  const [{ decodeImage }, { alphaMask }, { floorEllipse }] = await Promise.all([import("../src/lib/art-cut.js"), import("../public/js/cutout.js"), import("../public/js/floor-ellipse.js")]);
  const base = `${api.replace(/\/$/, "")}/${slug}`, get = (path) => fetchFn(`${base}${path}`, { signal: AbortSignal.timeout(60000) });
  const catalog = await (await get("/api/catalog")).json(), seen = new Set(), rows = [];
  for (const e of catalog.entries ?? []) for (const d of e.art?.saved ?? []) {
    if (e.kind === "tile" || !/^[0-9a-f]{64}$/.test(d.key) || seen.has(d.key)) continue;
    seen.add(d.key);
    const r = await get(`/art/${d.key}/cut`);
    if (!r.ok) { rows.push({ hash: d.key, entry: e.name ?? e.id, status: "no stored cut" }); continue; }
    const img = decodeImage(new Uint8Array(await r.arrayBuffer()));
    if (!img) { rows.push({ hash: d.key, entry: e.name ?? e.id, status: "undecodable" }); continue; }
    const mask = alphaMask(img), pick = (f) => f && { cx: Math.round(f.cx), rx: Math.round(f.rx), top: Math.round(f.top), front: Math.round(f.front) };
    const before = pick(floorEllipse(mask, img.width, img.height, undefined, false)), after = pick(floorEllipse(mask, img.width, img.height));
    rows.push({ hash: d.key, entry: e.name ?? e.id, kind: e.kind, before, after, status: JSON.stringify(before) === JSON.stringify(after) ? "same" : "changes" });
  }
  return rows;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2), slugs = args.filter((a) => !a.startsWith("--"));
  if (!slugs.length || (args.includes("--stances") && (args.includes("--apply") || args.includes("--undo"))) || (args.includes("--apply") && args.includes("--undo"))) { console.error("usage: cut-drawings.mjs <slug>... [--apply | --undo] [--include-drafts]"); process.exit(2); }
  const apply = args.includes("--apply"), undo = args.includes("--undo"), drafts = args.includes("--include-drafts"), api = process.env.PROMPTOCRACY_API || "https://promptocracy.us";
  let bad = false;
  if (args.includes("--stances")) {
    for (const slug of slugs) {
      const rows = await stanceChanges(slug, api), n = (st) => rows.filter((r) => r.status === st).length;
      console.log(`${slug}: ${rows.length} drawings with a cut (${n("same")} same, ${n("changes")} would change, ${n("no stored cut")} no public cut)`);
      for (const r of rows.filter((x) => x.status === "changes")) console.log(`  ${r.entry} (${r.kind}) ${r.hash.slice(0, 8)}: ${JSON.stringify(r.before)} -> ${JSON.stringify(r.after)}`);
      console.log("  dry run: nothing written.");
    }
    process.exit(0);
  }
  for (const slug of slugs) {
    const token = process.env[envKey("PROMPTOCRACY_MODERATOR_TOKEN", slug)];
    if (!token) { console.error(`no ${envKey("PROMPTOCRACY_MODERATOR_TOKEN", slug)} in the environment`); bad = true; continue; }
    try {
      const r = await run({ slug, api, token, apply, undo, drafts, predict: (todo, base) => predictLocally(todo, base) });
      if (r.fallback) console.log(`${slug}: the cut routes are not on ${api} yet; counting the drawings catalog.json names (saved-on-ticket and draft drawings are not public)`);
      console.log(describe(slug, r.drawings, r.predicted).join("\n"));
      if (r.cut) {
        console.log(`  cut now: ${fmt(tally(r.cut, (c) => c.state))}`);
        for (const c of r.cut) if (c.state !== "done") { const d = r.todo.find((t) => t.hash === c.hash); console.log(`    ${c.state}: ${d?.entry ?? "?"}${d?.ticket ? ` (${d.ticket})` : ""} ${c.hash.slice(0, 8)}`); }
        console.log(`  left to cut: ${r.after.filter((d) => d.cut === null || d.cut === "error").length}`);
      } else if (r.removed !== null) console.log(`  removed ${r.removed} cuts; left cut: ${r.after.filter((d) => d.cut !== null).length}`);
      else console.log(`  dry run: nothing written. Run again with --apply to cut them (--undo removes the cuts).`);
    } catch (e) { console.error(`cut-drawings ${slug}: ${e.message}`); bad = true; }
  }
  if (bad) process.exit(1);
}
