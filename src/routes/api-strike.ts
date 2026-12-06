// POST /<slug>/api/strike {creature: <id>}: strike a creature on the board (rules 601.2, 601.3; capability `creature-strike`). What it costs the creature is the game's rules' to say.
// The game's rules decide whether you may (the strikeCreature hook, opt-in and default deny, asked with the whole board: a game with no rule for strikes refuses every one; the engine adds that the creature
// is on the board), then the rules' afterAction runs with {kind: "strike", creature} and its hurt effect goes in the same batch. This route does the writing in ONE D1 batch whose first statement is the
// guard: it only logs if the day is still open, your turn not ended, you still stand where you did and the creature is still on the board on the tile and with the hearts the rules saw, otherwise NOT NULL fails and nothing is written (a 409). Two strikes
// racing for one heart: one batch wins, the other finds the hearts changed, so a rule's last-heart guard can't be raced. It also checks you are still as living as the rules saw you and that no other strike (of a
// creature or a player, rule 601.2's ctx.today.strikes) was recorded since the rules read the day's record, so a rule's once-a-day can't be raced either. A strike doesn't use your move, and a creature has no inbox, so nobody is notified.
import { getPlayer } from "../lib/auth";
import { RuleError, afterActionStatements, boardContext, bundleFor, checkStrikeCreature, hasStrike, loadGiven } from "../engine/host";
import { clockNow, dayOpenBinds, dayOpenSql, loadToday } from "../lib/day";
import { refusalBody, turnBlock } from "../lib/turn";
import { Ctx, json, nowIso, readJson, who } from "../lib/util";

/** @rule 601.3 */
export const post = async (ctx: Ctx) => {
  const { env, request } = ctx;
  const player = await getPlayer(env, request, ctx.data.game!);
  if (!player) return json({ error: "Log in to play." }, 401);
  const body = await readJson(request);
  if (!body || !Number.isSafeInteger(body.creature)) return json({ error: "Say which creature." }, 400);
  const nowMs = await clockNow(env);
  const { game, day, turn } = await loadToday(env, ctx.data.game!, nowMs, player.id);
  const blocked = turnBlock(game, day, turn, player, "strike", nowMs);
  if (blocked) return json(refusalBody(blocked), blocked.status);
  if (!hasStrike(game)) return json({ error: "The game's rules have no striking." }, 409);   // default deny, before any lookup: a game with no rule for strikes is refused cheaply
  const row: any = await env.DB.prepare("SELECT id, entry_id, hearts FROM creatures WHERE game_id = ? AND id = ? AND gone_day IS NULL").bind(game.id, body.creature).first();
  if (!row) return json({ error: "No such creature." }, 404);
  const creatureName = ((bundleFor(game).bundle as any).catalog ?? []).find((e: any) => e.id === row.entry_id)?.name ?? row.entry_id;
  const action = { kind: "strike", creature: row.id };
  let effectStatements: any[] = [], from: any = null, at: any = null, seen = 0;   // where the striker and the creature stood when the rules were asked, and how many strikes ctx.today.strikes held
  const now = nowIso(nowMs);
  try {
    const given = await loadGiven(env, game.id, player.id, game.day);
    const bctx = await boardContext(env, game, { moved: !!turn?.moved_at, gave: !!turn?.gave_at, given });
    const r = checkStrikeCreature(game, bctx, { ref: player.id }, row.id);
    if ("error" in r) return json({ error: r.error }, r.status);
    from = bctx.players.find((p: any) => p.ref === player.id) ?? null; at = bctx.creatures.find((c: any) => c.id === row.id) ?? null;
    if (!from || !at) return json({ error: "The board changed under you. Reload and try again." }, 409);
    seen = bctx.today.strikes.length;
    effectStatements = afterActionStatements(env, game, bctx, { ref: player.id }, action, now);
  } catch (e) {
    if (e instanceof RuleError) { console.error(e.message); return json({ error: "A rule could not be checked. Try again later." }, 500); }
    throw e;
  }
  const text = `${who(player.display_name, player.color)} struck ${creatureName}.`;
  try {
    await env.DB.batch([
      env.DB.prepare(
        `INSERT INTO events (game_id, kind, text, created_at, day, phase, template, args, player_id)
         SELECT g.id, 'creature_struck', CASE WHEN ${dayOpenSql}
                AND EXISTS (SELECT 1 FROM creatures c WHERE c.game_id = g.id AND c.id = ? AND c.gone_day IS NULL AND c.hearts IS ? AND c.x = ? AND c.y = ? AND c.z = ?)
                AND EXISTS (SELECT 1 FROM players q WHERE q.game_id = g.id AND q.id = ? AND q.dead_day IS ? AND q.x = ? AND q.y = ? AND q.z = ?)
                AND (SELECT COUNT(*) FROM events e WHERE e.game_id = g.id AND e.day = g.day AND e.kind IN ('creature_struck', 'player_struck') AND e.player_id IS NOT NULL) = ?
                THEN ? ELSE NULL END, ?, g.day, 'day', 'creatureStruck', json_object('by', ?, 'creature', ?), ?
         FROM games g WHERE g.id = ?`,
      ).bind(...dayOpenBinds(game.day, nowMs, player.id), row.id, row.hearts, at.x, at.y, at.z, player.id, from.deadDay ?? null, from.x, from.y, from.z, seen, text, now, player.id, row.id, player.id, game.id),
      ...effectStatements,
    ]);
  } catch (e: any) {
    const msg = String(e?.message || e) + String(e?.cause?.message || "");
    if (/NOT NULL constraint failed|CHECK constraint failed/i.test(msg)) return json({ error: "The board changed under you. Reload and try again." }, 409);
    console.error("strike failed:", msg);
    return json({ error: "Could not strike. Try again." }, 500);
  }
  return json({ ok: true, struck: { creature: row.id } });
};
