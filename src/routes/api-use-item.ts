// POST /<slug>/api/use-item {entry: "I3"}: use up one of the catalog items you hold (rule 704.1; capability `item-use`). What a use gives back is the game's rules' to say.
// The game's rules decide whether you may (the useItem hook, opt-in and default deny, asked with the whole board: a game with no rule for using items refuses every use; the engine adds that you hold one),
// then the rules' afterAction runs with {kind: "use_item", entry} and its effects (a grant of what you get back) go in the same batch. This route does the writing in ONE D1 batch whose first statement
// is the guard: it only logs if the day is still open, your turn not ended and you still hold exactly as many of the item as the rules saw and the user's dead_day is what the rules saw (a strike that killed them meanwhile is a 409; so the unit the rules judged is the unit that goes: a give or
// a use that landed meanwhile changes the count), otherwise NOT NULL fails and nothing is written (a 409). Two uses racing for one unit: one batch wins, the other finds the count at 0; the CHECK on
// player_items.count is the last backstop. A use doesn't use your move, is not a give, and is recorded as a History line (no table of its own).
import { getPlayer } from "../lib/auth";
import { RuleError, afterActionStatements, boardContext, checkUseItem, hasUseItem, itemEntriesOf, loadGiven } from "../engine/host";
import { clockNow, dayOpenBinds, dayOpenSql, devControl, loadToday } from "../lib/day";
import { refusalBody, turnBlock } from "../lib/turn";
import { Ctx, json, nowIso, readJson, who } from "../lib/util";

/** @rule 704.1 */
export const post = async (ctx: Ctx) => {
  const { env, request } = ctx;
  const player = await getPlayer(env, request, ctx.data.game!);
  if (!player) return json({ error: "Log in to play." }, 401);
  const body = await readJson(request);
  if (!body || typeof body.entry !== "string") return json({ error: "Say which item." }, 400);
  const nowMs = await clockNow(env);
  const { game, day, turn } = await loadToday(env, ctx.data.game!, nowMs, player.id);
  const blocked = turnBlock(game, day, turn, player, "use_item", nowMs);
  if (blocked) return json(refusalBody(blocked), blocked.status);
  if (!hasUseItem(game)) return json({ error: "The game's rules have no using of items." }, 409);   // default deny, before any lookup: a game with no rule for using items is refused cheaply
  const item = itemEntriesOf(game).find((e) => e.id === body.entry);
  if (!item) return json({ error: "No such item." }, 404);
  const action = { kind: "use_item", entry: item.id };
  let effectStatements: any[] = [], saw = 0;   // how many of the item the rules saw the player hold
  let deadDay: number | null = null;   // the user's dead_day as the rules saw it (null: alive). A Ghost may use items if the rules allow, so the guard pins the state rather than requiring a living player
  const now = nowIso(nowMs);
  try {
    const given = await loadGiven(env, game.id, player.id, game.day);
    const bctx = await boardContext(env, game, { moved: !!turn?.moved_at, gave: !!turn?.gave_at, given });
    const r = checkUseItem(game, bctx, { ref: player.id }, item.id);
    if ("error" in r) return json({ error: r.error }, r.status);
    saw = bctx.players.find((p: any) => p.ref === player.id)?.items?.[item.id] ?? 0;
    deadDay = bctx.players.find((p: any) => p.ref === player.id)?.deadDay ?? null;
    if (saw < 1) return json({ error: "The board changed under you. Reload and try again." }, 409);
    effectStatements = afterActionStatements(env, game, bctx, { ref: player.id }, action, now);
  } catch (e) {
    if (e instanceof RuleError) { console.error(e.message); return json({ error: "A rule could not be checked. Try again later." }, 500); }
    throw e;
  }
  const hook = await devControl(env, "before_use_batch");   // DEV_MODE only (null in production): the test runs a death here, between the rules' check and the commit (tests/use-item.mjs)
  if (hook) await env.DB.prepare(hook).run();
  const text = `${who(player.display_name, player.color)} used a ${item.name ?? item.id} (${item.id}).`;
  try {
    await env.DB.batch([
      env.DB.prepare(
        `INSERT INTO events (game_id, kind, text, created_at, day, phase, template, args, player_id)
         SELECT g.id, 'item_used', CASE WHEN ${dayOpenSql}
                AND COALESCE((SELECT i.count FROM player_items i WHERE i.game_id = g.id AND i.player_id = ? AND i.entry_id = ?), 0) = ?
                AND EXISTS (SELECT 1 FROM players s WHERE s.game_id = g.id AND s.id = ? AND s.dead_day IS ?)
                THEN ? ELSE NULL END, ?, g.day, 'day', 'itemUsed', json_object('by', ?, 'entry', ?), ?
         FROM games g WHERE g.id = ?`,
      ).bind(...dayOpenBinds(game.day, nowMs, player.id), player.id, item.id, saw, player.id, deadDay, text, now, player.id, item.id, player.id, game.id),
      env.DB.prepare("UPDATE player_items SET count = count - 1 WHERE game_id = ? AND player_id = ? AND entry_id = ?").bind(game.id, player.id, item.id),
      ...effectStatements,
    ]);
  } catch (e: any) {
    const msg = String(e?.message || e) + String(e?.cause?.message || "");
    if (/NOT NULL constraint failed|CHECK constraint failed/i.test(msg)) return json({ error: "The board changed under you. Reload and try again." }, 409);
    console.error("use item failed:", msg);
    return json({ error: "Could not use the item. Try again." }, 500);
  }
  return json({ ok: true, used: { entry: item.id } });
};
