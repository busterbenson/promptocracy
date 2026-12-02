// POST /<slug>/api/give-creature {creature: <id>, entry: "I1"}: give a creature on the board one of the catalog items you hold (rule 704.1; capability `creature-items`). Giving MOVES it: your count
// goes down by 1 and the creature holds 1 more.
// The game's rules decide whether you may (the giveCreature hook, opt-in, asked with the whole board: next to it, a living giver ...; the engine adds that the creature is on the board and that you
// hold one), then the rules' afterAction runs with {kind: "give_creature", creature, entry} and its eat and hurt effects go in the same batch. This route does the writing in ONE D1 batch whose
// first statement is the guard: it only logs if the day is still open, your turn not ended, you still hold one, the creature is still on the board with the hearts and holdings the rules saw,
// otherwise NOT NULL fails and nothing is written (a 409). Two gives racing for one holding: one batch wins, the other finds the count at 0; the CHECK on player_items.count is the last
// backstop. Giving doesn't use your move. A creature has no inbox, so nobody is notified.
import { getPlayer } from "../lib/auth";
import { RuleError, afterActionStatements, boardContext, bundleFor, checkGiveCreature, itemEntriesOf, loadGiven } from "../engine/host";
import { clockNow, dayOpenBinds, dayOpenSql, loadToday } from "../lib/day";
import { aItem } from "../lib/items";
import { refusalBody, turnBlock } from "../lib/turn";
import { Ctx, json, nowIso, readJson, who } from "../lib/util";

/** @rule 704.1 */
export const post = async (ctx: Ctx) => {
  const { env, request } = ctx;
  const player = await getPlayer(env, request, ctx.data.game!);
  if (!player) return json({ error: "Log in to play." }, 401);
  const body = await readJson(request);
  if (!body || !Number.isSafeInteger(body.creature)) return json({ error: "Say which creature." }, 400);
  if (typeof body.entry !== "string") return json({ error: "Say which item." }, 400);
  const nowMs = await clockNow(env);
  const { game, day, turn } = await loadToday(env, ctx.data.game!, nowMs, player.id);
  const blocked = turnBlock(game, day, turn, player, "give_creature", nowMs);
  if (blocked) return json(refusalBody(blocked), blocked.status);
  const item = itemEntriesOf(game).find((e) => e.id === body.entry);
  if (!item) return json({ error: "No such item." }, 404);
  const row: any = await env.DB.prepare("SELECT id, entry_id, hearts FROM creatures WHERE game_id = ? AND id = ? AND gone_day IS NULL").bind(game.id, body.creature).first();
  if (!row) return json({ error: "No such creature." }, 404);
  const creatureName = ((bundleFor(game).bundle as any).catalog ?? []).find((e: any) => e.id === row.entry_id)?.name ?? row.entry_id;
  const action = { kind: "give_creature", creature: row.id, entry: item.id };
  let rule = 0, seenHeld = 0, seenGives = 0, effectStatements: any[] = [];
  const now = nowIso(nowMs);
  try {
    const given = await loadGiven(env, game.id, player.id, game.day);
    const bctx = await boardContext(env, game, { moved: !!turn?.moved_at, gave: !!turn?.gave_at, given });
    const r = checkGiveCreature(game, bctx, { ref: player.id }, row.id, item.id);
    if ("error" in r) return json({ error: r.error }, r.status);
    rule = r.rule;
    seenGives = bctx.today.gives.filter((g: any) => g.to.creature !== undefined).length;   // the gives to creatures today the rules saw (capability `today`): the batch below holds only while no other has landed
    seenHeld = bctx.creatures.find((c: any) => c.id === row.id)?.items?.[item.id] ?? 0;
    effectStatements = afterActionStatements(env, game, bctx, { ref: player.id }, action, now);
  } catch (e) {
    if (e instanceof RuleError) { console.error(e.message); return json({ error: "A rule could not be checked. Try again later." }, 500); }
    throw e;
  }
  const text = `${who(player.display_name, player.color)} gave ${creatureName} ${aItem(item)}.`;
  try {
    await env.DB.batch([
      env.DB.prepare(
        `INSERT INTO events (game_id, kind, text, created_at, day, phase, template, args, player_id)
         SELECT g.id, 'creature_given', CASE WHEN ${dayOpenSql}
                AND COALESCE((SELECT i.count FROM player_items i WHERE i.game_id = g.id AND i.player_id = ? AND i.entry_id = ?), 0) >= 1
                AND EXISTS (SELECT 1 FROM creatures c WHERE c.game_id = g.id AND c.id = ? AND c.gone_day IS NULL AND c.hearts IS ?)
                AND COALESCE((SELECT k.count FROM creature_items k WHERE k.game_id = g.id AND k.creature_id = ? AND k.entry_id = ?), 0) = ?
                AND (SELECT COUNT(*) FROM creature_item_moves m WHERE m.game_id = g.id AND m.kind = 'give' AND m.day = g.day) = ?
                THEN ? ELSE NULL END, ?, g.day, 'day', 'creatureGiven', json_object('from', ?, 'creature', ?, 'entry', ?), ?
         FROM games g WHERE g.id = ?`,
      ).bind(...dayOpenBinds(game.day, nowMs, player.id), player.id, item.id, row.id, row.hearts, row.id, item.id, seenHeld, seenGives, text, now, player.id, row.id, item.id, player.id, game.id),
      env.DB.prepare("UPDATE player_items SET count = count - 1 WHERE game_id = ? AND player_id = ? AND entry_id = ?").bind(game.id, player.id, item.id),
      env.DB.prepare(
        `INSERT INTO creature_items (game_id, creature_id, entry_id, count) VALUES (?, ?, ?, 1)
         ON CONFLICT (game_id, creature_id, entry_id) DO UPDATE SET count = count + 1`,
      ).bind(game.id, row.id, item.id),
      env.DB.prepare("INSERT INTO creature_item_moves (game_id, kind, creature_id, from_player_id, entry_id, rule, day, created_at) VALUES (?, 'give', ?, ?, ?, ?, ?, ?)")
        .bind(game.id, row.id, player.id, item.id, rule || null, game.day, now),
      ...effectStatements,
    ]);
  } catch (e: any) {
    const msg = String(e?.message || e) + String(e?.cause?.message || "");
    if (/NOT NULL constraint failed|CHECK constraint failed/i.test(msg)) return json({ error: "The board changed under you. Reload and try again." }, 409);
    console.error("give creature failed:", msg);
    return json({ error: "Could not give the item. Try again." }, 500);
  }
  return json({ ok: true, gave: { creature: row.id, entry: item.id } });
};
