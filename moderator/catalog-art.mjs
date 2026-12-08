// The night's catalog-art pass (rule 701.6): every entry that comes into catalog.json with no drawing gets one, the night it is made.
// A proposal appends an entry with a name, a kind and attrs and nothing else (moderator/APPLY.md; catalogAppendProblems refuses any other
// edit), so it has no art prompt and, having no ticket, nothing in the Worker could start a drawing for it. This pass is the platform's half: after
// the night's proposals and builds are applied (never inside a proposal's own commit, which must stay an append), it asks the Worker to draw
// each entry that has none, ONE at a time (POST /<slug>/api/moderator/catalog-art: the Worker writes the prompt and the look, draws once, looks
// once, stores the picture), writes `art` (and `flavor.look` when the entry has none) into that entry, and commits it as its own commit
// ("Catalog art: I2, I3", trailer Catalog-Art). Also writes the size class the writer chose (`art.scale`). Never touches attrs, name, kind or any entry that already has a drawing.
//
// It never fails a night: a draw that errors is a log line, the entry stays undrawn and the next night's pass asks again; a time or draw cap
// defers the rest the same way; the checks run before the commit and a failure puts catalog.json back. An entry with no madeBy (the starter
// creature, written by hand) is listed as skipped, not drawn: it already has a look on the board (D3 of the plan; Buster decides).
// It takes git, the checks and the Worker call as parameters, so this file imports nothing from process-day.mjs and scripts/catalog-art.mjs can use it.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { sizeClassOf } from "../public/js/size-class.js";

export const MAX_DRAWS = 6;                 // draws a night; the rest wait for the next
export const MIN_LEFT_MS = 150_000;         // a draw is started only with this long left before the claim (one takes up to ~60 s, and the checks follow)
export const CALL_TIMEOUT_MS = 120_000;     // one entry's request (the Worker's own budget for a draw is 27 s; this is the line on the wire)
const KEY = /^[0-9a-f]{64}$/;
const MADE_BY = /^[PW][1-9]\d{0,5}$/;
const isObj = (v) => !!v && typeof v === "object" && !Array.isArray(v);
const hasArt = (e) => Array.isArray(e?.art?.saved) && e.art.saved.some((d) => typeof d?.key === "string" && d.key);

/** The entries that have no drawing: {todo: made by a proposal or a ticket, skipped: no madeBy (starters)}. @rule 701.6 */
export function lackingArt(catalog) {
  const todo = [], skipped = [];
  for (const e of Array.isArray(catalog) ? catalog : []) {
    if (!isObj(e) || hasArt(e) || typeof e.id !== "string") continue;
    (MADE_BY.test(String(e.madeBy ?? "")) ? todo : skipped).push(e);
  }
  return { todo, skipped };
}

/** The art prompt the entry's current default drawing was made from (its `art.saved` record), "" when there is none: the text a redraw note changes. */
export const promptOf = (e) => { const d = e?.art?.saved?.find((x) => x?.key === e.art.default) ?? e?.art?.saved?.[0]; return typeof d?.prompt === "string" ? d.prompt.replace(/\s+/g, " ").trim().slice(0, 300) : ""; };
/** What the Worker is sent for an entry: its identity, the attrs a drawing reads and the colour its flavor names (`color`, or `colour`), nothing else. @rule 701.6 */
export const entryToSend = (e) => {
  const color = [e.flavor?.color, e.flavor?.colour].find((c) => typeof c === "string" && c.trim());
  return { id: e.id, name: e.name, kind: e.kind, madeBy: e.madeBy ?? null, attrs: isObj(e.attrs) ? e.attrs : {}, ...(color ? { color: color.replace(/\s+/g, " ").trim().slice(0, 30) } : {}) };
};

/**
 * The pass. `call(entry)` asks the Worker and returns {status, body}; `left()` is the time left before the night's claim (ms); `git(args, dir)` and
 * `check(dir)` are process-day's (check returns {ok, out}). Returns {drawn: [{id, name, key, verdict, reason}], failed: [{id, name, error}],
 * deferred: [id], skipped: [id], commit: sha | null, error?: text} (error: the checks refused the result; catalog.json was put back).
 * `only` (a list of ids) limits it to those entries; `redraw` (ids) draws those entries again although they have a drawing (the operator's redo, the Worker's `force`); `note` (operator text, redraws only) says what to change: it goes to the Worker with the entry's current art prompt, which folds it into the new prompt as a player's Redraw note is (rule 801.11), and is kept nowhere here. `day` rotates the queue when the cap bites (see below). `stage` draws (the Worker stores each picture and remembers it, so asking again later is free) but writes and commits nothing: the operator looks first. With dryRun it asks nothing and writes nothing: {would: [{id, name, kind, madeBy}], skipped}. @rule 701.6
 */
export async function catalogArtPass({ dir, call, left = () => Infinity, git, check, log = () => {}, dryRun = false, max = MAX_DRAWS, minLeftMs = MIN_LEFT_MS, only = null, stage = false, day = 0, redraw = null, note = "" }) {
  const path = join(dir, "catalog.json");
  let catalog;
  try { catalog = existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : []; } catch { return { drawn: [], failed: [], deferred: [], skipped: [], commit: null, error: "catalog.json could not be read" }; }
  if (!Array.isArray(catalog)) return { drawn: [], failed: [], deferred: [], skipped: [], commit: null, error: "catalog.json is not a list of entries" };
  const found = lackingArt(catalog), skipped = found.skipped;
  // `redraw` (the operator's, by id): entries that HAVE a drawing are drawn again (the Worker's force), the new one first in saved and the default; only those
  const again = Array.isArray(redraw) && redraw.length ? catalog.filter((e) => isObj(e) && redraw.includes(e.id) && MADE_BY.test(String(e.madeBy ?? ""))) : null;
  const todo = again ?? (only ? found.todo.filter((e) => only.includes(e.id)) : found.todo);
  if (dryRun) return { would: todo.map((e) => ({ id: e.id, name: e.name, kind: e.kind, madeBy: e.madeBy })), skipped: skipped.map((e) => e.id) };
  const drawn = [], failed = [], deferred = [];
  let stop = false;
  // The cap counts attempts (a failed call can bill), so an entry the image model never draws would take a slot every night and, at the front of the
  // queue, starve the ones behind it. When the cap bites, each night starts one place further along (`day`), so every entry gets its turns.
  const order = todo.length > max && Number.isInteger(day) && day > 0 ? [...todo.slice(day % todo.length), ...todo.slice(0, day % todo.length)] : todo;
  for (const e of order) {
    if (stop || drawn.length + failed.length >= max || left() < minLeftMs) { deferred.push(e.id); continue; }
    let r;
    try { r = await call(entryToSend(e), !!again, again && note ? { note, prompt: promptOf(e) } : undefined); } catch (err) { r = { status: 0, body: { error: String(err?.message || err) } }; }
    if (r.status === 200 && KEY.test(String(r.body?.key ?? ""))) {
      const prompt = String(r.body.prompt ?? "").replace(/\s+/g, " ").trim().slice(0, 300);
      const kept = again && Array.isArray(e.art?.saved) ? e.art.saved.filter((d) => d?.key !== r.body.key) : [];
      // the size class the writer chose (public/js/size-class.js): one that is not a class is none, and a redraw keeps the entry's own when the writer gave none
      const scale = sizeClassOf(r.body.scale) ?? (again ? sizeClassOf(e.art?.scale) : null);
      e.art = { saved: [{ key: r.body.key, ...(prompt ? { prompt } : {}) }, ...kept], default: r.body.key, ...(scale ? { scale } : {}) };
      const look = String(r.body.look ?? "").replace(/\s+/g, " ").trim();
      if (look && !e.flavor?.look) e.flavor = { ...(isObj(e.flavor) ? e.flavor : {}), look };
      drawn.push({ id: e.id, name: e.name, kind: e.kind, scale: e.art.scale ?? null, size: e.attrs?.size ?? null, key: r.body.key, verdict: String(r.body.verdict ?? ""), reason: String(r.body.reason ?? "") });
      log({ event: "catalog_art", id: e.id, key: r.body.key, verdict: r.body.verdict, existing: r.body.existing === true });
    } else {
      failed.push({ id: e.id, name: e.name, error: String(r.body?.error ?? `answered ${r.status}`).slice(0, 200) });
      log({ event: "catalog_art_failed", id: e.id, status: r.status, error: String(r.body?.error ?? "").slice(0, 200) });
      if ([401, 503].includes(r.status)) stop = true;   // a wrong token or an exhausted budget is the same for every entry: ask no more tonight
    }
  }
  if (!drawn.length || stage) return { drawn, failed, deferred, skipped: skipped.map((e) => e.id), commit: null };
  writeFileSync(path, `${JSON.stringify(catalog, null, 2)}\n`);
  const chk = check(dir);
  if (!chk.ok) {
    git(["checkout", "HEAD", "--", "catalog.json"], dir);
    log({ event: "catalog_art_refused", detail: String(chk.out ?? "").slice(-300) });
    return { drawn: [], failed: [...failed, ...drawn.map((d) => ({ id: d.id, name: d.name, error: "the checks refused the catalog with its drawing" }))], deferred, skipped: skipped.map((e) => e.id), commit: null, error: `the checks refused it: ${String(chk.out ?? "").slice(-200)}` };
  }
  const ids = drawn.map((d) => d.id);
  git(["add", "catalog.json"], dir);
  git(["commit", "-q", "-m", `Catalog art: ${ids.join(", ")}\n\nEvery entry has a drawing (rule 701.6): ${drawn.map((d) => `${d.id} ${d.name}`).join("; ")}.\n\nCatalog-Art: ${ids.join(",")}`], dir);
  return { drawn, failed, deferred, skipped: skipped.map((e) => e.id), commit: git(["rev-parse", "HEAD"], dir).trim() };
}

// ---- size classes for entries that are already drawn (art gates, `scripts/catalog-art.mjs --classify`) ------------------------------------------------------
/** The kinds the board sizes by class (public/js/pieces.js): a structure and a creature. An item, a feature and a tile are drawn at card size only. */
export const CLASSIFIED_KINDS = ["structure", "creature"];
const keyOf = (e) => (KEY.test(String(e?.art?.default)) ? e.art.default : e?.art?.saved?.find((d) => KEY.test(String(d?.key)))?.key) ?? null;

/** The entries that have a drawing and no size class, of a kind the board sizes by class (the starter Blob has no drawing, so it is not here). A commission's entry counts like any other. */
export function lackingScale(catalog) {
  return (Array.isArray(catalog) ? catalog : []).filter((e) => isObj(e) && typeof e.id === "string" && CLASSIFIED_KINDS.includes(e.kind) && hasArt(e) && !sizeClassOf(e.art?.scale));
}

/**
 * Asks the Worker for each such entry's size class, ONE at a time (`call(entry)` -> {status, body: {scale}}), and returns {would} for a dry run (nothing asked) or
 * {classified: [{id, name, kind, size, key, scale}], failed: [{id, name, error}]}. It writes NOTHING: the classes are the operator's to look at first. `key` is the
 * drawing the class was judged for, so a later publish can tell if the entry's drawing has changed since. `only` limits it to those ids. @rule 701.6
 */
export async function classifyPass({ dir, call, dryRun = false, only = null, max = 60 }) {
  const path = join(dir, "catalog.json");
  let catalog;
  try { catalog = existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : []; } catch { return { classified: [], failed: [], error: "catalog.json could not be read" }; }
  const todo = lackingScale(catalog).filter((e) => !only || only.includes(e.id));
  if (dryRun) return { would: todo.map((e) => ({ id: e.id, name: e.name, kind: e.kind, madeBy: e.madeBy ?? null })) };
  const classified = [], failed = [];
  let stop = false;
  for (const e of todo) {
    if (stop || classified.length + failed.length >= max) { failed.push({ id: e.id, name: e.name, error: "not asked (stopped)" }); continue; }
    let r;
    try { r = await call(entryToSend(e)); } catch (err) { r = { status: 0, body: { error: String(err?.message || err) } }; }
    const scale = r.status === 200 ? sizeClassOf(r.body?.scale) : null;
    if (scale) classified.push({ id: e.id, name: e.name, kind: e.kind, size: e.attrs?.size ?? null, key: keyOf(e), scale });
    else { failed.push({ id: e.id, name: e.name, error: String(r.body?.error ?? `answered ${r.status}`).slice(0, 200) }); if ([401, 503].includes(r.status)) stop = true; }
  }
  return { classified, failed };
}

/**
 * Writes the STAGED classes (`staged`: [{id, name, key, scale}], what classifyPass returned and the operator looked at) into `art.scale` and commits them alone
 * ("Catalog art: size classes S3, S5", trailer Catalog-Art so the reconcile takes it off before it reverts an older commit). No question is asked here. An entry
 * whose drawing is no longer the one judged, that now has a class, or is gone is left alone and listed in `stale`. The checks run before the commit and a refusal
 * puts catalog.json back. Returns {applied: [{id, name, scale}], stale: [{id, why}], commit: sha | null, error?}. @rule 701.6
 */
export function applyClasses({ dir, staged, git, check }) {
  const path = join(dir, "catalog.json");
  let catalog;
  try { catalog = JSON.parse(readFileSync(path, "utf8")); } catch { return { applied: [], stale: [], commit: null, error: "catalog.json could not be read" }; }
  if (!Array.isArray(catalog)) return { applied: [], stale: [], commit: null, error: "catalog.json is not a list of entries" };
  const applied = [], stale = [];
  for (const c of Array.isArray(staged) ? staged : []) {
    if (!isObj(c)) { stale.push({ id: String(c), why: "not an entry" }); continue; }
    const e = catalog.find((x) => isObj(x) && x.id === c.id), scale = sizeClassOf(c.scale);
    if (!e || !scale) stale.push({ id: c.id, why: e ? "the staged class is not a size class" : "the entry is gone" });
    else if (!hasArt(e) || keyOf(e) !== c.key) stale.push({ id: c.id, why: "its drawing is not the one the class was judged for" });
    else if (sizeClassOf(e.art?.scale)) stale.push({ id: c.id, why: `it has a class now (${e.art.scale})` });
    else if (!CLASSIFIED_KINDS.includes(e.kind)) stale.push({ id: c.id, why: `a ${e.kind} has no size class` });
    else { e.art = { ...e.art, scale }; applied.push({ id: e.id, name: e.name, scale }); }
  }
  if (!applied.length) return { applied, stale, commit: null };
  writeFileSync(path, `${JSON.stringify(catalog, null, 2)}\n`);
  const chk = check(dir);
  if (!chk.ok) { git(["checkout", "HEAD", "--", "catalog.json"], dir); return { applied: [], stale, commit: null, error: `the checks refused it: ${String(chk.out ?? "").slice(-200)}` }; }
  const ids = applied.map((d) => d.id);
  git(["add", "catalog.json"], dir);
  git(["commit", "-q", "-m", `Catalog art: size classes ${ids.join(", ")}\n\nA size class (art.scale) for drawings that had none, so entries of one class draw alike: ${applied.map((d) => `${d.id} ${d.name} ${d.scale}`).join("; ")}.\n\nCatalog-Art: ${ids.join(",")}`], dir);
  return { applied, stale, commit: git(["rev-parse", "HEAD"], dir).trim() };
}

/** The lines a notification carries for a pass that kept a failed look, failed or deferred something; "" when there is nothing to say. @rule 701.6 */
export function reportOf(r) {
  const lines = [];
  for (const d of r.drawn ?? []) if (d.verdict !== "passed") lines.push(`${d.id} ${d.name}: drawn, kept, but ${d.verdict === "unchecked" ? "not looked at" : "it failed its look"}${d.reason ? ` (${d.reason.replace(/[.\s]+$/, "")})` : ""}.`);
  for (const f of r.failed ?? []) lines.push(`${f.id} ${f.name}: not drawn (${f.error}); the next night asks again.`);
  if (r.deferred?.length) lines.push(`Waiting for the next night: ${r.deferred.join(", ")}.`);
  if (r.error) lines.push(r.error);
  return lines.join("\n");
}
