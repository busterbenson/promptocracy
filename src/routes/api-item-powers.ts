// Naming an item and writing a spell (rule 704.1; capabilities `item-names`, `item-spells`; migration 0035; the DIY Spellbook, W15). A game has them only when one of its rules answers the nameItem
// or writeSpell hook; the routes answer 404 otherwise. The site stores and shows; the game's rules decide who may (rule code never reads a name or a spell's words).
//   GET  /<slug>/api/items/<id>   one item's card facts: {entry, name: {given, by: {name, color}} | null, first_finder: {name, color} | null,
//                                 you: null | {holds, can_name: {allowed, reason?} | null, can_spell: {allowed, reason?} | null, spell: {name, text, effect} | null, menu}}
//   POST /<slug>/api/name-item    {entry, name}: a holder the rules allow names the item KIND, once (1..40 characters). History says so.
//   POST /<slug>/api/write-spell  {entry, name, text, effect}: a holder the rules allow writes ONE spell at a time: a name (<= 40), its text (<= 280, History only) and an effect from the fixed menu.
//                                 It waits, private to its writer, until a night casts it (src/engine/host.ts); the book's rule decides where it lands.
// Every write goes through, in this order: sign-in, the game has the hook, the item, the words, the rule's hook (asked with the whole board), then ONE guarded statement: the midnight lock (rule 107.1) and
// "you still hold one" are re-read inside the INSERT, so a write that races midnight or the book's passing cannot land after it.
import { getPlayer } from "../lib/auth";
import { clockNow, isLocked, loadToday, lockMessage } from "../lib/day";
import { lockOpenBinds, lockOpenSql } from "../lib/day-gate.js";
import { RuleError, boardContext, checkNameItem, checkWriteSpell, hasNameItem, hasWriteSpell, itemEntriesOf } from "../engine/host";
import { cleanName } from "../engine/capabilities/item-names.js";
import { SPELL_EFFECTS, SPELL_NAME_MAX, SPELL_TEXT_MAX, cleanSpellField } from "../engine/capabilities/item-spells.js";
import { itemLabel } from "../lib/spellbook";
import { refusalBody } from "../lib/turn";
import { Ctx, Env, colorOf, json, nowIso, readJson, who } from "../lib/util";

const HOLDS = "EXISTS (SELECT 1 FROM player_items i WHERE i.game_id = g.id AND i.player_id = ? AND i.entry_id = ? AND i.count >= 1)";

/** The game the write is about, fresh, with the reason it can't be written to now, or null. @rule 107.1, 704.1 */
async function gate(env: Env, game: any, nowMs: number) {
  const { game: g, day } = await loadToday(env, game, nowMs);
  if (g.status === "over") return { g, why: json({ error: "The game is over." }, 409) };
  if (g.status !== "playing" || !day) return { g, why: json({ error: "The game has not started yet." }, 409) };
  if (isLocked(g, day, nowMs)) return { g, why: json(refusalBody({ status: 423, error: lockMessage(day.n), processing_day: day.n }), 423) };
  return { g, why: null };
}

/** Asks a hook with the whole board; a rule that fails is a refusal too. @rule 704.1 */
async function ask(g: any, env: Env, check: (g: any, ctx: any, me: { ref: string }, entry: string) => any, me: string, entry: string) {
  try {
    return check(g, await boardContext(env, g), { ref: me }, entry);
  } catch (e) {
    if (e instanceof RuleError) { console.error(e.message); return { error: "A rule could not be checked. Try again later.", status: 500 }; }
    throw e;
  }
}

/** POST /api/name-item {entry, name}. @rule 704.1 */
export const name = async (ctx: Ctx) => {
  const { env, request } = ctx;
  const game0 = ctx.data.game!;
  if (!hasNameItem(game0)) return json({ error: "There is no naming of items in this game." }, 404);
  const player = await getPlayer(env, request, game0);
  if (!player) return json({ error: "Log in to play." }, 401);
  const body = await readJson(request);
  if (!body || typeof body.entry !== "string") return json({ error: "Say which item." }, 400);
  const given = cleanName(body.name);
  if (given === null) return json({ error: "A name is 1 to 40 characters, no control characters." }, 400);
  const nowMs = await clockNow(env);
  const { g, why } = await gate(env, game0, nowMs);
  if (why) return why;
  const item = itemEntriesOf(g).find((e) => e.id === body.entry);
  if (!item) return json({ error: "No such item." }, 404);
  const taken: any = await env.DB.prepare("SELECT 1 AS x FROM item_names WHERE game_id = ? AND entry_id = ?").bind(g.id, item.id).first();
  if (taken) return json({ error: "It has a name already." }, 409);
  const r = await ask(g, env, checkNameItem, player.id, item.id);
  if ("error" in r) return json({ error: r.error }, r.status);
  const now = nowIso(nowMs);
  const text = `${who(player.display_name, player.color)} named the ${item.name ?? item.id} "${given}".`;
  try {
    const out = await env.DB.batch([
      env.DB.prepare(
        `INSERT INTO item_names (game_id, entry_id, name, named_by, day, created_at) SELECT g.id, ?, ?, ?, g.day, ? FROM games g WHERE g.id = ? AND ${lockOpenSql} AND ${HOLDS}`,
      ).bind(item.id, given, player.id, now, g.id, ...lockOpenBinds(nowMs), player.id, item.id),
      env.DB.prepare(
        `INSERT INTO events (game_id, kind, text, created_at, day, phase, template, args, player_id)
         SELECT n.game_id, 'item_named', ?, ?, g.day, 'day', 'itemNamed', json_object('entry', ?), n.named_by FROM item_names n JOIN games g ON g.id = n.game_id
         WHERE n.game_id = ? AND n.entry_id = ? AND n.named_by = ? AND n.created_at = ?`,
      ).bind(text, now, item.id, g.id, item.id, player.id, now),
    ]);
    if (!(out[0]?.meta?.changes > 0)) return json({ error: "The board changed under you. Reload and try again." }, 409);
  } catch (e: any) {
    const msg = String(e?.message || e) + String(e?.cause?.message || "");
    if (/UNIQUE constraint failed|constraint failed/i.test(msg)) return json({ error: "It has a name already." }, 409);
    console.error("name item failed:", msg);
    return json({ error: "Could not name it. Try again." }, 500);
  }
  return json({ ok: true, entry: item.id, name: given });
};

/** POST /api/write-spell {entry, name, text, effect}. @rule 704.1 */
export const spell = async (ctx: Ctx) => {
  const { env, request } = ctx;
  const game0 = ctx.data.game!;
  if (!hasWriteSpell(game0)) return json({ error: "There are no spells in this game." }, 404);
  const player = await getPlayer(env, request, game0);
  if (!player) return json({ error: "Log in to play." }, 401);
  const body = await readJson(request);
  if (!body || typeof body.entry !== "string") return json({ error: "Say which item." }, 400);
  const sname = cleanSpellField(body.name, SPELL_NAME_MAX), stext = cleanSpellField(body.text, SPELL_TEXT_MAX, true);
  if (sname === null) return json({ error: `A spell's name is 1 to ${SPELL_NAME_MAX} characters.` }, 400);
  if (stext === null) return json({ error: `A spell's words are 1 to ${SPELL_TEXT_MAX} characters.` }, 400);
  if (!SPELL_EFFECTS.some((e) => e.id === body.effect)) return json({ error: "Pick one of the effects on the list." }, 400);
  const nowMs = await clockNow(env);
  const { g, why } = await gate(env, game0, nowMs);
  if (why) return why;
  const item = itemEntriesOf(g).find((e) => e.id === body.entry);
  if (!item) return json({ error: "No such item." }, 404);
  const waiting: any = await env.DB.prepare("SELECT 1 AS x FROM item_spells WHERE game_id = ? AND entry_id = ? AND caster_id = ? AND cast_night IS NULL").bind(g.id, item.id, player.id).first();
  if (waiting) return json({ error: "You have a spell written already. It is cast when the night passes the book on." }, 409);
  const r = await ask(g, env, checkWriteSpell, player.id, item.id);
  if ("error" in r) return json({ error: r.error }, r.status);
  try {
    const out = await env.DB.prepare(
      `INSERT INTO item_spells (game_id, entry_id, caster_id, name, text, effect, written_day, created_at) SELECT g.id, ?, ?, ?, ?, ?, g.day, ? FROM games g WHERE g.id = ? AND ${lockOpenSql} AND ${HOLDS}`,
    ).bind(item.id, player.id, sname, stext, body.effect, nowIso(nowMs), g.id, ...lockOpenBinds(nowMs), player.id, item.id).run();
    if (!(out.meta?.changes > 0)) return json({ error: "The board changed under you. Reload and try again." }, 409);
  } catch (e: any) {
    const msg = String(e?.message || e) + String(e?.cause?.message || "");
    if (/UNIQUE constraint failed/i.test(msg)) return json({ error: "You have a spell written already. It is cast when the night passes the book on." }, 409);
    console.error("write spell failed:", msg);
    return json({ error: "Could not write the spell. Try again." }, 500);
  }
  return json({ ok: true, entry: item.id });
};

/** GET /api/items/<id>: what an item's card needs beyond the catalog: its given name, its first finder and, for a signed-in player, what they may do with it. @rule 704.1 */
export const one = async (ctx: Ctx) => {
  const { env, request, params } = ctx;
  const game0 = ctx.data.game!;
  const id = String(params.id ?? "").toUpperCase();
  const item = itemEntriesOf(game0).find((e) => e.id === id);
  if (!item) return json({ error: "There is no such item." }, 404);
  const nowMs = await clockNow(env);
  const { game: g, day } = await loadToday(env, game0, nowMs);
  const lock = g.status === "playing" && day && isLocked(g, day, nowMs) ? lockMessage(day.n) : null;
  const nm: any = await env.DB.prepare("SELECT n.name, p.display_name, p.color FROM item_names n LEFT JOIN players p ON p.game_id = n.game_id AND p.id = n.named_by WHERE n.game_id = ? AND n.entry_id = ?").bind(g.id, item.id).first();
  const ff: any = await env.DB.prepare(
    "SELECT p.display_name, p.color FROM item_moves m JOIN players p ON p.game_id = m.game_id AND p.id = m.player_id WHERE m.game_id = ? AND m.entry_id = ? AND m.kind = 'grant' ORDER BY m.id LIMIT 1",
  ).bind(g.id, item.id).first();
  const tag = (r: any) => (r?.display_name ? { name: r.display_name, color: colorOf(r.color) } : null);
  const out: any = { entry: item.id, label: itemLabel(item.name ?? item.id, nm?.name ?? null), name: nm ? { given: nm.name, by: tag(nm) } : null, first_finder: tag(ff), you: null };
  const player = await getPlayer(env, request, game0);
  if (player) {
    const held: any = await env.DB.prepare("SELECT count FROM player_items WHERE game_id = ? AND player_id = ? AND entry_id = ?").bind(g.id, player.id, item.id).first();
    const holds = (held?.count ?? 0) >= 1;
    const verdict = async (has: boolean, check: any, extra: string | null) => {
      if (!has) return null;
      if (!holds) return { allowed: false, reason: `You don't hold the ${item.name ?? item.id}.` };
      if (extra) return { allowed: false, reason: extra };
      if (lock) return { allowed: false, reason: lock };
      const r = await ask(g, env, check, player.id, item.id);
      return "error" in r ? { allowed: false, reason: r.error } : { allowed: true };
    };
    const sp: any = await env.DB.prepare("SELECT name, text, effect FROM item_spells WHERE game_id = ? AND entry_id = ? AND caster_id = ? AND cast_night IS NULL").bind(g.id, item.id, player.id).first();
    out.you = {
      holds,
      can_name: await verdict(hasNameItem(g), checkNameItem, nm ? "It has a name already." : null),
      can_spell: await verdict(hasWriteSpell(g), checkWriteSpell, sp ? "You have a spell written already." : null),
      spell: sp ? { name: sp.name, text: sp.text, effect: sp.effect } : null,
      menu: hasWriteSpell(g) ? SPELL_EFFECTS : [],
      limits: { name: 40, spell_name: SPELL_NAME_MAX, spell_text: SPELL_TEXT_MAX },
    };
  }
  return json(out);
};
