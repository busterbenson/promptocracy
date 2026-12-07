// POST /<slug>/api/act-on-structure {structure: <id>, verb: "roll"}: act on a structure on the board without moving (rule 701.5; capability `structure-action`; Rickshaw 530).
// The game's rules decide whether you may (the structureAction hook, opt-in and default deny, asked with the whole board: a game with no rule for it refuses every action on a structure; the engine adds that
// the structure is on the board and the verb is plain lower-case words), then the rules' afterAction runs with {kind: "structure_action", structure, verb} and what it returns (points, grant, remove ...) goes
// in the same batch. This route does the writing in ONE D1 batch whose first statement is the guard: it only logs if the day is still open, your turn not ended, you are still as living as the rules saw you
// and still stand where you did, the structure is still on the board where it was (same entry, same corner, not gone) and you have acted on it the same number of times today as when the rules were asked,
// otherwise NOT NULL fails and nothing is written (a 409). That last guard is what makes a double tap, or two devices, one action: a structure that stays on the board (a die) could otherwise pay twice.
// An action costs no move.
import { getPlayer } from "../lib/auth";
import { RuleError, afterActionStatements, boardContext, bundleFor, checkStructureAction, hasStructureAction, loadGiven } from "../engine/host";
import { clockNow, dayOpenBinds, dayOpenSql, loadToday } from "../lib/day";
import { refusalBody, turnBlock } from "../lib/turn";
import { Ctx, json, nowIso, readJson, who } from "../lib/util";

/** @rule 701.5 */
export const post = async (ctx: Ctx) => {
  const { env, request } = ctx;
  const player = await getPlayer(env, request, ctx.data.game!);
  if (!player) return json({ error: "Log in to play." }, 401);
  const body = await readJson(request);
  if (!body || !Number.isSafeInteger(body.structure) || typeof body.verb !== "string") return json({ error: "Say which structure (its id) and what to do with it." }, 400);
  const nowMs = await clockNow(env);
  const { game, day, turn } = await loadToday(env, ctx.data.game!, nowMs, player.id);
  const blocked = turnBlock(game, day, turn, player, "structure_action", nowMs);
  if (blocked) return json(refusalBody(blocked), blocked.status);
  if (!hasStructureAction(game)) return json({ error: "The game's rules have no acting on structures." }, 409);   // default deny, before any lookup
  const action = { kind: "structure_action", structure: body.structure, verb: body.verb };
  let effectStatements: any[] = [], from: any = null, at: any = null;   // where the actor stood and the structure was when the rules were asked
  // How many times this player has acted on this structure today, read BEFORE the rules are asked: the batch only lands if it is still that many (a second request that raced the first finds one more).
  const seen = ((await env.DB.prepare("SELECT COUNT(*) AS n FROM events WHERE game_id = ? AND day = ? AND kind = 'structure_acted' AND player_id = ? AND json_extract(args, '$.structure') = ?").bind(game.id, game.day, player.id, body.structure).first()) as any)?.n ?? 0;
  const now = nowIso(nowMs);
  try {
    const given = await loadGiven(env, game.id, player.id, game.day);
    const bctx = await boardContext(env, game, { moved: !!turn?.moved_at, gave: !!turn?.gave_at, given });
    const r = checkStructureAction(game, bctx, { ref: player.id }, body.structure, body.verb);
    if ("error" in r) return json({ error: r.error }, r.status);
    from = bctx.players.find((p: any) => p.ref === player.id) ?? null; at = bctx.structures.find((s: any) => s.id === body.structure) ?? null;
    if (!from || !at) return json({ error: "The board changed under you. Reload and try again." }, 409);
    effectStatements = afterActionStatements(env, game, bctx, { ref: player.id }, action, now);
  } catch (e) {
    if (e instanceof RuleError) { console.error(e.message); return json({ error: "A rule could not be checked. Try again later." }, 500); }
    throw e;
  }
  const name = ((bundleFor(game).bundle as any).catalog ?? []).find((e: any) => e.id === at.entry)?.name ?? at.entry;
  const text = `${who(player.display_name, player.color)} chose to ${body.verb} the ${name}.`;
  try {
    await env.DB.batch([
      env.DB.prepare(
        `INSERT INTO events (game_id, kind, text, created_at, day, phase, template, args, player_id)
         SELECT g.id, 'structure_acted', CASE WHEN ${dayOpenSql}
                AND EXISTS (SELECT 1 FROM players s WHERE s.game_id = g.id AND s.id = ? AND s.dead_day IS ? AND s.x = ? AND s.y = ? AND s.z = ?)
                AND EXISTS (SELECT 1 FROM structures o WHERE o.game_id = g.id AND o.id = ? AND o.entry_id = ? AND o.x = ? AND o.y = ? AND o.z = ? AND o.gone_day IS NULL)
                AND (SELECT COUNT(*) FROM events e WHERE e.game_id = g.id AND e.day = g.day AND e.kind = 'structure_acted' AND e.player_id = ? AND json_extract(e.args, '$.structure') = ?) = ?
                THEN ? ELSE NULL END, ?, g.day, 'day', 'structureActed', json_object('by', ?, 'structure', ?, 'entry', ?, 'verb', ?), ?
         FROM games g WHERE g.id = ?`,
      ).bind(...dayOpenBinds(game.day, nowMs, player.id), player.id, from.deadDay ?? null, from.x, from.y, from.z, at.id, at.entry, at.x, at.y, at.z, player.id, at.id, seen, text, now, player.id, at.id, at.entry, body.verb, player.id, game.id),
      ...effectStatements,
    ]);
  } catch (e: any) {
    const msg = String(e?.message || e) + String(e?.cause?.message || "");
    if (/NOT NULL constraint failed|CHECK constraint failed/i.test(msg)) return json({ error: "The board changed under you. Reload and try again." }, 409);
    console.error("act on structure failed:", msg);
    return json({ error: "Could not do that. Try again." }, 500);
  }
  return json({ ok: true, acted: { structure: at.id, verb: body.verb } });
};
