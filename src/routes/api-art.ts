// Generated art's routes (rules 701.1, 801.2, 106.7):
//   GET  /<slug>/art/<sha256>                  a drawing. Only 64-hex keys under tmp/ and art/ are ever read from the bucket. It is served when a
//                                              game's catalog.json names the hash, or a ticket that is not a Draft uses it, or it is on the viewer's
//                                              own Draft; anything else is a 404. A draft's picture is `private, no-store` until the ticket leaves
//                                              Draft; the rest is `public, immutable` (a key names exactly one picture).
//   GET  /<slug>/art/<sha256>/cut              the same drawing with its white page taken off (rule 801.2): the stored cut-out, same access and caching rules
//   POST /<slug>/api/tickets/<W3>/art          {entry, action: "save" | "default" | "redraw", hash?}: your draft's drawings. Save keeps one; default
//                                              picks which saved one the entry shows; redraw takes {note}: what to change (rule 801.11). One small model call
//                                              rewrites the entry's art prompt from the prompt, why the last drawing failed and the note, the new prompt is the
//                                              entry's, and it is drawn. It counts as one of Gremlin's messages. No note, no redraw.
import { CUT_VERSION } from "../../public/js/cutout.js";
import { getPlayer } from "../lib/auth";
import { HASH, MAX_NOTE, artCutKey, artKey, draftPrivate, tmpCutKey, tmpKey } from "../lib/art.js";
import { draw, entriesOf, lastReason, overBudget, release, reserve, save, setDefault } from "../lib/art";
import { rewriteFor } from "../lib/art-check";
import { PLAYER_MESSAGE_SQL, usedToday } from "../lib/chat.js";
import { clockNow, isLocked, loadToday, lockMessage, settingsOf, timeZoneOf } from "../lib/day";
import { dayOpenBinds, localDate, lockOpenBinds } from "../lib/day-gate.js";
import { EDIT_GUARD } from "../lib/tickets.js";
import { refusalBody } from "../lib/turn";
import { Ctx, json, nowIso, readJson } from "../lib/util";
import { catalogFor } from "./api-catalog";
import { mine, pageOf } from "./api-tickets";

const NO_STORE = "private, no-store", FOREVER = "public, max-age=31536000, immutable";

/** Who may see this drawing, and how it is cached: the same gate for the drawing and for its cut-out. @rule 701.1, 801.2 */
async function access(ctx: Ctx, hash: string): Promise<{ cache: string; saved: boolean } | null> {
  const { env, request } = ctx;
  const game = ctx.data.game!;
  const named = catalogFor(game).entries.some((e: any) => (e.art?.saved ?? []).some((d: any) => d.key === hash));
  let cache: string | null = named ? FOREVER : null, saved = named;
  if (!named) {
    const rows = ((await env.DB.prepare("SELECT t.state AS state, t.proposed_at AS proposed_at, t.player_id AS player_id, r.saved AS saved FROM art_refs r JOIN tickets t ON t.id = r.ticket_id WHERE r.hash = ? AND r.game_id = ?").bind(hash, game.id).all()).results ?? []) as any[];
    if (rows.some((r) => !draftPrivate(r))) cache = FOREVER;
    else if (rows.length) { const p = await getPlayer(env, request, game); if (p && rows.some((r) => r.player_id === p.id)) cache = NO_STORE; }
    saved = rows.some((r) => r.saved);
  }
  return cache ? { cache, saved } : null;
}

/** The first of `keys` that is a stored picture, as a response. */
async function serve(ctx: Ctx, keys: string[], etag: string, cache: string, only: string[]) {
  for (const key of keys) {
    const o = await ctx.env.ART.get(key);
    if (!o) continue;
    const type = o.httpMetadata?.contentType;
    if (!type || !only.includes(type)) return new Response("Not found", { status: 404 });
    return new Response(ctx.request.method === "HEAD" ? null : o.body, { headers: { "content-type": type, "cache-control": cache, etag: `"${etag}"`, "content-security-policy": "default-src 'none'; sandbox" } });
  }
  return new Response("Not found", { status: 404 });
}

// GET /<slug>/art/<sha256>
/** @rule 701.1, 801.2 */
export const get = async (ctx: Ctx) => {
  const hash = String(ctx.params.hash ?? "");
  if (!HASH.test(hash)) return new Response("Not found", { status: 404 });
  const a = await access(ctx, hash);
  if (!a) return new Response("Not found", { status: 404 });
  return serve(ctx, a.saved ? [artKey(hash), tmpKey(hash)] : [tmpKey(hash), artKey(hash)], hash, a.cache, ["image/png", "image/jpeg", "image/webp"]);
};

// GET /<slug>/art/<sha256>/cut: the drawing without its page (rule 801.2), the same access and caching as the drawing; a 404 when it has none
// (a tile, a drawing whose cut failed, one not cut yet): a view then shows the drawing itself.
/** @rule 701.1, 801.2 */
export const cut = async (ctx: Ctx) => {
  const hash = String(ctx.params.hash ?? "");
  if (!HASH.test(hash)) return new Response("Not found", { status: 404 });
  const a = await access(ctx, hash);
  if (!a) return new Response("Not found", { status: 404 });
  return serve(ctx, a.saved ? [artCutKey(hash), tmpCutKey(hash)] : [tmpCutKey(hash), artCutKey(hash)], `${hash}-c${CUT_VERSION}`, a.cache === FOREVER ? "public, max-age=86400" : a.cache, ["image/png"]);
};

// POST /<slug>/api/tickets/<W3>/art
/** @rule 801.2, 801.11, 106.7 */
export const act = async (ctx: Ctx) => {
  const { env } = ctx;
  const player = await getPlayer(env, ctx.request, ctx.data.game!);
  if (!player) return json({ error: "Log in to change a drawing." }, 401);
  const body = await readJson(ctx.request);
  const nowMs = await clockNow(env);
  const m = await mine(ctx, player, ctx.params.n, nowMs);
  if ("status" in m) return json(m.body, m.status);
  const { t, game } = m;
  const action = String(body?.action ?? "");
  if (!["save", "default", "redraw"].includes(action)) return json({ error: "Save, default or redraw." }, 400);
  const entries = entriesOf(JSON.parse(t.makes || "[]"));
  const want = String(body?.entry ?? "").trim().toLowerCase();
  const e = want ? entries.find((x) => x.name.toLowerCase() === want) : null;
  if (!e) return json({ error: `W${t.number} makes no such entry.` }, 404);
  const done = async (status: number, o: any) => json(status === 200 ? { ...o, ticket: await pageOf(ctx, t.number, player, await clockNow(env)) } : o, status);

  if (action !== "redraw") {
    const hash = String(body?.hash ?? "");
    if (!HASH.test(hash)) return json({ error: "That is not a drawing." }, 400);
    const r = action === "save" ? await save(env, game, player, t, e.name, hash, nowMs) : await setDefault(env, game, player, t, e.name, hash, nowMs);
    return done(r.status, r.body);
  }

  // Redraw (rule 801.11): the player says what to change, and there is no redraw without it. One small model call writes the entry's new art prompt from its
  // current one, why its last drawing failed and the note; the new prompt is the entry's and is drawn. It is one of the player's messages to Gremlin
  // (rule 106.7): the day's cap and the lock are the chat's own, in the same SQL statement as the chat's.
  const note = String(body?.note ?? "").replace(/\s+/g, " ").trim();
  if (!note) return json({ error: "Say what to change." }, 400);
  if (note.length > MAX_NOTE) return json({ error: `Keep it to ${MAX_NOTE} characters.` }, 400);
  const tz = timeZoneOf(game), date = localDate(tz, nowMs), cap: number = settingsOf(game)["gremlin.messages_per_day"];
  const last: any = e.prompt ? null : await env.DB.prepare("SELECT prompt FROM art_refs WHERE ticket_id = ? AND lower(entry_name) = lower(?) AND prompt != '' ORDER BY id DESC LIMIT 1").bind(t.id, e.name).first();
  const prompt = e.prompt || String(last?.prompt ?? "");
  if (!prompt) return json({ error: `There is nothing to draw ${e.name} from yet. Tell Gremlin what it looks like.` }, 409);
  if (await overBudget(env, game, tz, nowMs)) return json({ error: "Gremlin is out of budget this month, so nothing more is drawn until the 1st." }, 503);
  const used = await usedToday(env.DB, game.id, player.id, "gremlin", date);
  if (used >= cap) return json({ error: `${used} of ${cap} messages today. Gremlin is back at midnight.` }, 429);   // no model call for a redraw the cap would refuse
  const why = await lastReason(env, t.id, e.name, nowMs);   // read before the reservation: that is the entry's newest draw from here on
  const drawId = await reserve(env, game, t, e.name, prompt, nowMs);
  if (!drawId) return json({ error: `${e.name} is already being drawn.` }, 409);
  const rw = await rewriteFor(env, game, tz, player.id, { kind: e.kind, name: e.name, prompt, why, note });
  if (!rw.ok) { await release(env, drawId); return json({ error: `Gremlin could not rewrite the description just now. Nothing was drawn and no message was used. ${e.name} is as it was.` }, 502); }
  const at = await clockNow(env);   // the rewrite took seconds: the message and the write use the clock NOW
  const ins = await env.DB.prepare(PLAYER_MESSAGE_SQL).bind(game.id, player.id, "gremlin", date, game.day || null, `Redraw ${e.name}.`.slice(0, 200), t.id, nowIso(at), game.id, player.id, "gremlin", date, cap, game.id, ...lockOpenBinds(at)).run();
  if (!((ins as any)?.meta?.changes > 0)) {
    await release(env, drawId);
    const again = await loadToday(env, game, at, player.id);
    if (again.game.status === "playing" && again.day && isLocked(again.game, again.day, at)) return json(refusalBody({ status: 423, error: lockMessage(again.day.n), processing_day: again.day.n }), 423);
    return json({ error: `${await usedToday(env.DB, game.id, player.id, "gremlin", date)} of ${cap} messages today. Gremlin is back at midnight.` }, 429);
  }
  // The new prompt becomes the entry's own, in the ticket's makes, only if the ticket is still exactly as this request read it and still the player's open draft
  // (a Gremlin turn that wrote it meanwhile wins, and the message is given back): never a write over somebody else's.
  const makes = JSON.parse(t.makes || "[]"), at0 = makes.findIndex((m: any) => m && m.kind === "entry" && String(m.name).toLowerCase() === e.name.toLowerCase());
  makes[at0] = { ...makes[at0], art: { ...(makes[at0].art && typeof makes[at0].art === "object" ? makes[at0].art : {}), prompt: rw.prompt } };
  const wrote: any = await env.DB.prepare(`UPDATE tickets SET makes = ?, updated_at = ? WHERE ${EDIT_GUARD} AND makes = ?`).bind(JSON.stringify(makes), nowIso(at), t.id, player.id, ...dayOpenBinds(game.day, at, player.id), t.makes).run();
  if (!(wrote?.meta?.changes > 0)) {
    await release(env, drawId);
    await env.DB.prepare("DELETE FROM chat_messages WHERE id = ?").bind(Number((ins as any).meta.last_row_id)).run();
    return json({ error: "The ticket changed while Gremlin was rewriting. Try the redraw again." }, 409);
  }
  await env.DB.prepare("UPDATE art_draws SET prompt = ? WHERE id = ?").bind(rw.prompt, drawId).run();
  ctx.waitUntil(draw(env, { game, player, ticket: t, name: e.name, prompt: rw.prompt, kind: e.kind, attrs: e.attrs, tz, drawId, mode: "redraw" }));
  return done(200, { ok: true, redrawing: true, prompt: rw.prompt });
};
