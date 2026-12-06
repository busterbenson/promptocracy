// POST /<slug>/api/strike-player {player: <color key>}: strike another player's piece (rules 601.2, 603.1; capability `player-strike`). What it costs them is the game's rules' to say.
// The game's rules decide whether you may (the strikePlayer hook, opt-in and default deny, asked with the whole board and ctx.today: a game with no rule for it refuses every strike of a player; the engine adds
// that the target is another player of the game), then the rules' afterAction runs with {kind: "strike_player", target} and its hurtPlayer effect goes in the same batch. This route does the writing in ONE D1
// batch whose first statement is the guard: it only logs if the day is still open, your turn not ended, you are still as living as the rules saw you and still stand where you did, the target still stands where
// they did with the hearts and the living state the rules saw, and no other strike (of a player or a creature) was recorded since the rules read ctx.today.strikes, otherwise NOT NULL fails and nothing is written
// (a 409). Two strikes racing for one heart: one batch wins, the other finds the hearts changed; two by one player: one wins, the other finds the record longer, so a rule's once-a-day can't be raced. A strike doesn't use your move.
import { getPlayer } from "../lib/auth";
import { RuleError, afterActionStatements, boardContext, checkStrikePlayer, hasStrikePlayer, loadGiven } from "../engine/host";
import { clockNow, dayOpenBinds, dayOpenSql, loadToday } from "../lib/day";
import { refusalBody, turnBlock } from "../lib/turn";
import { Ctx, json, nowIso, readJson, who } from "../lib/util";

/** @rule 601.2 */
export const post = async (ctx: Ctx) => {
  const { env, request } = ctx;
  const player = await getPlayer(env, request, ctx.data.game!);
  if (!player) return json({ error: "Log in to play." }, 401);
  const body = await readJson(request);
  if (!body || typeof body.player !== "string") return json({ error: "Say whose piece, by color." }, 400);
  const nowMs = await clockNow(env);
  const { game, day, turn } = await loadToday(env, ctx.data.game!, nowMs, player.id);
  const blocked = turnBlock(game, day, turn, player, "strike_player", nowMs);
  if (blocked) return json(refusalBody(blocked), blocked.status);
  if (!hasStrikePlayer(game)) return json({ error: "The game's rules have no striking of players." }, 409);   // default deny, before any lookup: a game with no rule for it is refused cheaply
  const row: any = await env.DB.prepare("SELECT id, display_name, color FROM players WHERE game_id = ? AND color = ?").bind(game.id, body.player).first();
  if (!row) return json({ error: "No such player." }, 404);
  const action = { kind: "strike_player", target: row.id };
  let effectStatements: any[] = [], from: any = null, at: any = null, seen = 0;   // where the striker and the target stood when the rules were asked, the target's hearts and state, and how many strikes ctx.today.strikes held
  const now = nowIso(nowMs);
  try {
    const given = await loadGiven(env, game.id, player.id, game.day);
    const bctx = await boardContext(env, game, { moved: !!turn?.moved_at, gave: !!turn?.gave_at, given });
    const r = checkStrikePlayer(game, bctx, { ref: player.id }, row.id);
    if ("error" in r) return json({ error: r.error }, r.status);
    from = bctx.players.find((p: any) => p.ref === player.id) ?? null; at = bctx.players.find((p: any) => p.ref === row.id) ?? null;
    if (!from || !at) return json({ error: "The board changed under you. Reload and try again." }, 409);
    seen = bctx.today.strikes.length;
    effectStatements = afterActionStatements(env, game, bctx, { ref: player.id }, action, now);
  } catch (e) {
    if (e instanceof RuleError) { console.error(e.message); return json({ error: "A rule could not be checked. Try again later." }, 500); }
    throw e;
  }
  const text = `${who(player.display_name, player.color)} struck ${who(row.display_name, row.color)}.`;
  try {
    await env.DB.batch([
      env.DB.prepare(
        `INSERT INTO events (game_id, kind, text, created_at, day, phase, template, args, player_id)
         SELECT g.id, 'player_struck', CASE WHEN ${dayOpenSql}
                AND EXISTS (SELECT 1 FROM players q WHERE q.game_id = g.id AND q.id = ? AND q.hearts IS ? AND q.dead_day IS ? AND q.x = ? AND q.y = ? AND q.z = ?)
                AND EXISTS (SELECT 1 FROM players s WHERE s.game_id = g.id AND s.id = ? AND s.dead_day IS ? AND s.x = ? AND s.y = ? AND s.z = ?)
                AND (SELECT COUNT(*) FROM events e WHERE e.game_id = g.id AND e.day = g.day AND e.kind IN ('creature_struck', 'player_struck') AND e.player_id IS NOT NULL) = ?
                THEN ? ELSE NULL END, ?, g.day, 'day', 'playerStruck', json_object('by', ?, 'target', ?), ?
         FROM games g WHERE g.id = ?`,
      ).bind(...dayOpenBinds(game.day, nowMs, player.id), row.id, at.hearts ?? null, at.deadDay ?? null, at.x, at.y, at.z, player.id, from.deadDay ?? null, from.x, from.y, from.z, seen, text, now, player.id, row.id, player.id, game.id),
      ...effectStatements,
    ]);
  } catch (e: any) {
    const msg = String(e?.message || e) + String(e?.cause?.message || "");
    if (/NOT NULL constraint failed|CHECK constraint failed/i.test(msg)) return json({ error: "The board changed under you. Reload and try again." }, 409);
    console.error("strike player failed:", msg);
    return json({ error: "Could not strike. Try again." }, 500);
  }
  return json({ ok: true, struck: { player: body.player } });
};
