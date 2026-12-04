import { hasSpellbook, itemEntriesOf, loadHeld, stateOf } from "../engine/host";
import { effectLabel, itemLabel, loadItemNames } from "../lib/spellbook";
import { getPlayer } from "../lib/auth";
import { Ctx, colorOf, json, nowIso, readJson } from "../lib/util";
import { COLS, FROM, ticketView } from "../lib/ticket-view";
import { view } from "./api-proposals";

export const get = async ({ env, request, data }: Ctx) => {
  const p = await getPlayer(env, request, data.game!);
  if (!p) return json({ error: "Not logged in." }, 401);
  return json({
    user: { email: p.email, name: p.display_name },
    player: { color: colorOf(p.color), shape: p.shape, score: p.score, turn_order: p.turn_order, is_host: !!p.is_host, hearts: p.hearts ?? 3, state: stateOf(p) },
  });
};

/** Most rows of each kind it lists, newest first. */
const ITEMS_MAX = 200;

// GET /api/me/items: your own proposals and tickets in every state, for the Yours page. Read-only; nothing of anyone else's. A proposal that is a
// commission is its ticket (listed under the tickets). A draft proposal is listed only while it can still be locked in (today's).
// {proposals: [...as GET /api/proposals shows them], tickets: [...as GET /api/tickets shows them], score, held, emails: whether this game's emails reach you}
/** @rule 103.2, 801.2, 801.4 */
export const items = async ({ env, request, data }: Ctx) => {
  const game = data.game!;
  const p = await getPlayer(env, request, game);
  if (!p) return json({ error: "Not logged in." }, 401);
  const held0 = (await loadHeld(env, game.id))[p.id] ?? {};
  const props = (await env.DB.prepare(
    `SELECT q.*, p.display_name AS name, p.color FROM proposals q JOIN players p ON p.game_id = q.game_id AND p.id = q.player_id
     WHERE q.game_id = ? AND q.player_id = ? AND q.kind != 'commission' AND (q.status != 'draft' OR q.day_proposed = ?)
     ORDER BY q.created_at DESC, q.number DESC LIMIT ${ITEMS_MAX}`,
  ).bind(game.id, p.id, game.day ?? 0).all()).results as any[];
  const tix = (await env.DB.prepare(
    `SELECT ${COLS} ${FROM} WHERE t.game_id = ? AND t.player_id = ? ORDER BY t.updated_at DESC, t.number DESC LIMIT ${ITEMS_MAX}`,
  ).bind(game.id, p.id).all()).results as any[];
  // The items you hold (rule 704.1), under the name a holder gave them, each with the spell you have written and not yet cast (private to you until the night casts it).
  const given = await loadItemNames(env, game.id, hasSpellbook(game)), spells = (await env.DB.prepare("SELECT entry_id, name, effect FROM item_spells WHERE game_id = ? AND caster_id = ? AND cast_night IS NULL").bind(game.id, p.id).all()).results as any[];
  const held = itemEntriesOf(game).filter((e) => (held0[e.id] ?? 0) > 0).map((e) => {
    const sp = spells.find((x) => x.entry_id === e.id);
    return { entry: e.id, name: itemLabel(e.name ?? e.id, given[e.id]), count: held0[e.id], spell: sp ? { name: sp.name, effect: effectLabel(sp.effect) ?? sp.effect } : null };
  });
  const off: any = await env.DB.prepare("SELECT emails_off_at FROM players WHERE id = ? AND game_id = ?").bind(p.id, game.id).first();
  return json({ proposals: props.map((r) => view(r, p.id)), tickets: tix.map((r) => ticketView(r, p.id)), score: p.score, held, emails: !off?.emails_off_at });
};

// POST /api/me/emails {on: true|false}: the "Email me game updates" switch on Your Stuff. It changes only the caller's own row in this game (players.emails_off_at); the in-game
// notifications are the same either way, and sign-in emails are not game emails and always come. {ok, emails}
/** @rule 102.4 */
export const emails = async ({ env, request, data }: Ctx) => {
  const game = data.game!;
  const p = await getPlayer(env, request, game);
  if (!p) return json({ error: "Not logged in." }, 401);
  const body = await readJson(request);
  if (!body || typeof body.on !== "boolean") return json({ error: "Send {on: true} or {on: false}." }, 400);
  await env.DB.prepare(body.on ? "UPDATE players SET emails_off_at = NULL WHERE id = ? AND game_id = ?" : "UPDATE players SET emails_off_at = COALESCE(emails_off_at, ?) WHERE id = ? AND game_id = ?")
    .bind(...(body.on ? [p.id, game.id] : [nowIso(), p.id, game.id])).run();
  return json({ ok: true, emails: body.on });
};
