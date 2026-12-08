// A drawing for a catalog entry that has none (rules 701.1, 701.6): the Worker's half. The pure parts (the entry's shape, the writer's question) are
// src/lib/catalog-art.js; the route is POST /<slug>/api/moderator/catalog-art (src/routes/api-moderator.ts); the pass that calls it is
// moderator/catalog-art.mjs. One entry a call, awaited (a drawing is 10-25 s, not a waitUntil: the caller needs the key). It reuses the ticket path's
// own building blocks (makePicture, ensureCut, the check) and shares none of its tables: no ticket, so no art_refs or art_draws row; the picture is
// stored saved (art/<hash>) because nothing is a draft here. One draw, one look: a drawing that fails its look is KEPT and reported (Buster, 2026-12-01),
// never redrawn by itself; the operator's `force` is the only redo.
import { artCostMicro, artKey, isNano, DRAWING_STALE_MS, MAX_PROMPT, REWRITE_MODEL, REWRITE_TIMEOUT_MS, plainReason, sha256Hex } from "./art.js";
import { CHECK_FAILED, CUT_JUDGED, makePicture, modelOf, overBudget } from "./art";
import { rewriteFor } from "./art-check";
import { CUT_FAILED, ensureCut } from "./art-cuts";
import { callModel, logCall } from "./agent";
import { CLASSIFY_SCHEMA, CLASSIFY_SYSTEM, MADE_BY, WRITE_SCHEMA, WRITE_SYSTEM, classifyAsk, fallbackPrompt, readClass, readEntry, readOperatorNote, readWritten, writeAsk } from "./catalog-art.js";
import { clockNow, timeZoneOf } from "./day";
import { fitClass, sizeClassOf } from "../../public/js/size-class.js";
import { Ctx, Env, json, nowIso, readJson } from "./util";

type Entry = { id: string; name: string; kind: string; madeBy: string | null; attrs: any; color?: string };

/** The words that made an entry, from the site's own records: a proposal's title and words, a ticket's title and brief. "" when there are none. @rule 701.6 */
async function sourceOf(env: Env, game: any, madeBy: string | null): Promise<string> {
  const m = madeBy ? MADE_BY.exec(madeBy) : null;
  if (!m) return "";
  try {
    const row: any = m[1] === "P"
      ? await env.DB.prepare("SELECT title, words FROM proposals WHERE game_id = ? AND number = ?").bind(game.id, Number(m[2])).first()
      : await env.DB.prepare("SELECT title, brief AS words FROM tickets WHERE game_id = ? AND number = ?").bind(game.id, Number(m[2])).first();
    return [row?.title, row?.words].filter((x) => typeof x === "string" && x.trim()).join(". ");
  } catch { return ""; }
}

/**
 * The art prompt and the look line for an entry (one call to the cheapest model, logged as `art_prompt` and counted in the month's budget). A missing
 * key, an error or an answer with no prompt falls back to the entry's own name, which the describer then expands as it does for every prompt: the
 * entry is still drawn. ART_PROMPT_STUB (the tests only): "fail" makes the call fail; with the tests' image stand-in and no model stub the answer
 * is made from the name, so a test can tell what was stored. Never throws. @rule 701.6
 */
export async function writeFor(env: Env, game: any, tz: string, e: Entry, source: string): Promise<{ prompt: string; look: string; scale: string | null; written: boolean }> {
  const fall = { prompt: fallbackPrompt(e.name), look: "", scale: null, written: false };
  if (env.ART_PROMPT_STUB === "fail") return fall;
  if (env.ART_STUB && env.ART_CHECK_STUB !== "model") return { prompt: `${e.name}, a ${e.kind}`, look: `a ${e.name}`.slice(0, 100), scale: null, written: true };
  const t0 = Date.now();
  let r;
  try {
    r = await callModel(env, { model: REWRITE_MODEL, maxTokens: 2000, effort: "low", timeoutMs: REWRITE_TIMEOUT_MS, schema: WRITE_SCHEMA, system: WRITE_SYSTEM, messages: [{ role: "user", content: writeAsk({ kind: e.kind, name: e.name, attrs: e.attrs, source, color: e.color }) }] });
  } catch { r = null; }
  if (!r || !r.ok) {
    await logCall(env, game, tz, Date.now(), { player_id: null, agent: "gremlin", purpose: "art_prompt", model: REWRITE_MODEL, outcome: "failed", ms: Date.now() - t0, reason: r && !r.ok ? r.reason : "error", usage: r && !r.ok ? r.usage : undefined });
    return fall;
  }
  await logCall(env, game, tz, Date.now(), { player_id: null, agent: "gremlin", purpose: "art_prompt", model: REWRITE_MODEL, outcome: "ok", ms: r.ms, usage: r.usage });
  const w = readWritten(r.text, e.kind === "structure" ? e.attrs?.size : null);
  return w ? { ...w, written: true } : fall;
}

/** The reply for a row: what the moderator writes into the entry, and what it reports. */
const replyOf = (row: any, extra: any = {}) => ({
  id: row.entry_id, key: row.hash, prompt: row.prompt ?? "", look: row.look ?? "", scale: sizeClassOf(row.scale),
  // "passed" a clean look, "failed" a drawing kept with a failed look or cut, "unchecked" one that was not looked at
  verdict: !row.reason ? "passed" : String(row.reason).startsWith("unchecked") ? "unchecked" : "failed",
  reason: plainReason("done", row.reason), ...extra,
});

/**
 * POST /<slug>/api/moderator/catalog-art {entry: {id, name, kind, madeBy, attrs}, force?, note?, prompt?}: draws one catalog entry that has no drawing. Answers
 * {id, key, prompt, look, verdict, reason, existing}: `key` is the picture's hash (art/<key>), what the entry's `art.saved` names. An entry that is
 * already drawn answers with its stored key and draws nothing (a second call costs nothing), unless `force`. 503 over the month's budget, 409 when a
 * call for the entry is out, 502 when the image model drew nothing (the entry stays undrawn, the row says why). Bearer-token only.
 * A forced redraw may carry `note` (the operator's words on what to change, at most MAX_OPERATOR_NOTE characters; `prompt` is the entry's current art prompt, which the
 * moderator reads from the catalog): the entry's new art prompt is then the player's Redraw rewrite (`rewriteFor`, rule 801.11) of that prompt (else the row's last one,
 * else the writer's) with the note, drawn instead of the writer's. The note goes to the rewrite's question and nowhere else: it is not stored, not logged and not echoed;
 * a rewrite that fails draws nothing (502). Notes do not stack: each starts from the prompt SENT (the committed drawing's), so two notes to combine go in one. @rule 701.6, 801.11
 */
export async function catalogArt(ctx: Ctx): Promise<Response> {
  const { env } = ctx, game = ctx.data.game!;
  const body = await readJson(ctx.request);
  const read = readEntry(body?.entry);
  if (read.error) return json({ error: read.error }, 400);
  const e: Entry = read.entry, force = body?.force === true;
  const asked = readOperatorNote(body);
  if (asked.error) return json({ error: asked.error }, 400);
  const operatorNote = asked.note;
  const nowMs = await clockNow(env), tz = timeZoneOf(game);
  const have: any = await env.DB.prepare("SELECT * FROM catalog_art WHERE game_id = ? AND entry_id = ?").bind(game.id, e.id).first();
  if (have && have.state === "done" && have.hash && !force && have.name === e.name && have.kind === e.kind && (await env.ART.head(artKey(have.hash)))) return json(replyOf(have, { existing: true }));
  if (await overBudget(env, game, tz, nowMs)) return json({ error: "The game is over its month's model budget; nothing was drawn." }, 503);
  // one call per entry at a time: a pending row younger than DRAWING_STALE_MS blocks (the upsert changes nothing); an older one is a call that died
  const reserve: any = await env.DB.prepare(`INSERT INTO catalog_art (game_id, entry_id, name, kind, state, started_at) VALUES (?, ?, ?, ?, 'pending', ?)
    ON CONFLICT (game_id, entry_id) DO UPDATE SET name = excluded.name, kind = excluded.kind, state = 'pending', prompt = NULL, look = NULL, scale = NULL, hash = NULL, reason = NULL, model = NULL, started_at = excluded.started_at, ended_at = NULL
    WHERE catalog_art.state != 'pending' OR catalog_art.started_at < ?`).bind(game.id, e.id, e.name, e.kind, nowIso(nowMs), nowIso(nowMs - DRAWING_STALE_MS)).run();
  if (!((reserve as any)?.meta?.changes > 0)) return json({ error: `${e.id} is being drawn already.` }, 409);
  const t0 = Date.now(), model = modelOf(env), startedAt = nowIso(nowMs);
  let drew = false;
  const fail = async (reason: string, billed = false, message = "") => {
    await env.DB.prepare("UPDATE catalog_art SET state = 'failed', reason = ?, ended_at = ? WHERE game_id = ? AND entry_id = ? AND state = 'pending' AND started_at = ?").bind(reason.slice(0, 120), nowIso(Date.now()), game.id, e.id, startedAt).run().catch(() => {});
    await logCall(env, game, tz, Date.now(), { player_id: null, agent: "gremlin", purpose: "art", model, outcome: "failed", ms: Date.now() - t0, reason, ...(isNano(model) && (billed || drew) ? { cost_micro: artCostMicro(model) } : {}) });
    return json({ error: message || plainReason("failed", reason) || "The image model drew nothing.", id: e.id }, 502);
  };
  try {
    const w = await writeFor(env, game, tz, e, await sourceOf(env, game, e.madeBy));
    if (operatorNote) {
      // the operator's redraw note, folded in exactly as a player's Redraw note is (rewriteFor, rule 801.11): the entry's current prompt, changed only where the note asks
      const current = String(body?.prompt ?? "").replace(/\s+/g, " ").trim().slice(0, MAX_PROMPT) || String(have?.prompt ?? "") || w.prompt;
      const rw = await rewriteFor(env, game, tz, null, { kind: e.kind, name: e.name, prompt: current, why: "", note: operatorNote });
      if (!rw.ok) return fail(`rewrite: ${rw.reason}`, false, "The new description could not be written from the note, so nothing was drawn.");   // nothing is drawn, nothing is billed
      w.prompt = rw.prompt;
    }
    const out = await makePicture(env, { game, tz, playerId: null, kind: e.kind, attrs: e.attrs, prompt: w.prompt, color: e.color });
    drew = true;
    const hash = await sha256Hex(out.made.bytes);
    await env.ART.put(artKey(hash), out.made.bytes, { httpMetadata: { contentType: out.made.type } });
    await env.DB.prepare("INSERT OR IGNORE INTO art_objects (hash, size_bytes, content_type, model, created_at) VALUES (?, ?, ?, ?, ?)").bind(hash, out.made.bytes.length, out.made.type, env.ART_STUB ? `stub:${env.ART_STUB}` : model, nowIso(Date.now())).run();
    let note = out.verdict === "fail" ? `${CHECK_FAILED}${out.reason}` : out.verdict === "unchecked" ? `unchecked: ${out.reason}` : null;
    await logCall(env, game, tz, Date.now(), { player_id: null, agent: "gremlin", purpose: "art", model, outcome: "ok", ms: Date.now() - t0, cost_micro: artCostMicro(model), usage: (out.made as any).usage });
    // the cut-out, as for any drawing: recorded, kept, never redrawn (a creature or a structure whose cut fails says so, as on a ticket)
    const cut = await ensureCut(env, hash, e.kind).catch(() => ({ state: "error" }));
    if (out.looked && !note && CUT_FAILED.includes(cut.state) && CUT_JUDGED.includes(e.kind)) note = `${CHECK_FAILED}cut: ${cut.state}`;
    // only while the row is still THIS call's (its own started_at): a call that ran past DRAWING_STALE_MS may have been taken over, and its late answer must not overwrite the newer one
    const done: any = await env.DB.prepare("UPDATE catalog_art SET state = 'done', prompt = ?, look = ?, scale = ?, hash = ?, reason = ?, model = ?, ended_at = ? WHERE game_id = ? AND entry_id = ? AND state = 'pending' AND started_at = ?")
      .bind(w.prompt, w.look, w.scale, hash, note ? note.slice(0, 120) : null, env.ART_STUB ? `stub:${env.ART_STUB}` : model, nowIso(Date.now()), game.id, e.id, startedAt).run();
    if (!(done?.meta?.changes > 0)) return json({ error: `${e.id} was taken over by a newer call while this one drew; ask again.`, id: e.id }, 409);
    const row: any = await env.DB.prepare("SELECT * FROM catalog_art WHERE game_id = ? AND entry_id = ?").bind(game.id, e.id).first();
    return json(replyOf(row, { existing: false }));
  } catch (err: any) {
    console.error("art: a catalog drawing failed:", err?.message || "error");
    return fail(drew ? "could not store it" : String(err?.message || "error"), err?.billed === true);
  }
}

/**
 * GET /<slug>/api/moderator/catalog-art/<id>: the stored picture of a drawn entry (bearer token), so the operator can look at it BEFORE the entry's
 * art is committed (nothing public serves it until a bundled catalog.json names it). 404 when the entry has no drawing. @rule 701.6
 */
export async function catalogArtPicture(ctx: Ctx, id: string): Promise<Response> {
  const row: any = await ctx.env.DB.prepare("SELECT hash FROM catalog_art WHERE game_id = ? AND entry_id = ? AND state = 'done'").bind(ctx.data.game!.id, id).first();
  const o = row?.hash ? await ctx.env.ART.get(artKey(row.hash)) : null;
  const type = o?.httpMetadata?.contentType;
  if (!o || !type) return json({ error: "No drawing for that entry." }, 404);
  return new Response(o.body, { headers: { "content-type": type, "cache-control": "private, no-store", "content-security-policy": "default-src 'none'; sandbox" } });
}

/**
 * POST /<slug>/api/moderator/catalog-art-classify {entry: {id, name, kind, madeBy, attrs}}: the size class of an entry that is ALREADY drawn (art gates,
 * `scripts/catalog-art.mjs --classify`). One call to the cheapest model (the writer's model and size rubric, `classifyAsk`, logged `art_scale`, counted in the
 * month's budget); nothing is drawn and nothing is stored: no catalog_art row, no picture, no table. Answers {id, scale}. Only a structure or a creature is
 * classified (the board sizes nothing else by class). 503 over the month's budget, 502 when the model gave no class (the caller asks again or leaves the entry
 * as it is). Bearer-token only. @rule 701.6
 */
export async function catalogClassify(ctx: Ctx): Promise<Response> {
  const { env } = ctx, game = ctx.data.game!;
  const read = readEntry((await readJson(ctx.request))?.entry);
  if (read.error) return json({ error: read.error }, 400);
  const e: Entry = read.entry;
  if (e.kind !== "structure" && e.kind !== "creature") return json({ error: "only a structure or a creature has a size class" }, 400);
  const nowMs = await clockNow(env), tz = timeZoneOf(game);
  if (await overBudget(env, game, tz, nowMs)) return json({ error: "The game is over its month's model budget; nothing was asked." }, 503);
  const t0 = Date.now();
  let scale: string | null = null, reason = "error";
  if (env.ART_PROMPT_STUB === "fail") reason = "stub fail";
  else if (env.ART_STUB && env.ART_CHECK_STUB !== "model") scale = fitClass("medium", e.kind === "structure" ? e.attrs?.size : null);   // the tests' stand-in, as writeFor's (a structure's footprint decides the class it fits)
  else {
    let r;
    try { r = await callModel(env, { model: REWRITE_MODEL, maxTokens: 500, effort: "low", timeoutMs: REWRITE_TIMEOUT_MS, schema: CLASSIFY_SCHEMA, system: CLASSIFY_SYSTEM, messages: [{ role: "user", content: classifyAsk({ kind: e.kind, name: e.name, attrs: e.attrs, source: await sourceOf(env, game, e.madeBy) }) }] }); } catch { r = null; }
    const ok = !!r && r.ok;
    await logCall(env, game, tz, Date.now(), { player_id: null, agent: "gremlin", purpose: "art_scale", model: REWRITE_MODEL, outcome: ok ? "ok" : "failed", ms: r ? r.ms : Date.now() - t0, ...(!ok ? { reason: r && !r.ok ? r.reason : "error" } : {}), usage: r ? r.usage : undefined });
    if (r && r.ok) { scale = readClass(r.text, e.kind === "structure" ? e.attrs?.size : null); reason = "not a size class"; } else if (r && !r.ok) reason = String(r.reason ?? "error");
  }
  if (!scale) return json({ error: `The model gave no size class (${reason}).`, id: e.id }, 502);
  return json({ id: e.id, scale });
}
