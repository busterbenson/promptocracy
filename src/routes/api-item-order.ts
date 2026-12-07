// POST /<slug>/api/item-order {order: ["I1", "I2", ...]}: save the order of the signed-in player's Inventory Bar (rule 702.1; capability `site-panels`, migration 0043; Rickshaw 209.1).
// The order is the player's own arrangement of what the site shows: the catalog item entry ids they dragged the bar into, at most 100, each once, each an item of the catalog. It changes nothing in play, so it is
// not a game action: no History line, and the midnight lock does not stop it. It is saved only while the game's rules show this player the bar (the sitePanels hook answers an "inventory-bar" panel): with no bar
// there is nothing to arrange (409). Replaces the earlier order. Answers {order}. GET /api/panels carries it back on the bar's panel.
import { boardContext, hasSitePanels, itemEntriesOf, sitePanelsOf } from "../engine/host";
import { getPlayer } from "../lib/auth";
import { Ctx, json, nowIso, readJson } from "../lib/util";

/** The most entries an order may hold. */
export const ORDER_MAX = 100;

/**
 * The saved order of a player's bar, or []: only entries that are still items of the catalog (an item a later rule change took out is dropped, so the page never sends it back and has its save refused).
 * A read that fails (the table is missing, the JSON is bad) is logged and answers [] so the page and the Day Info Card still load. @rule 702.1
 */
export async function loadItemOrder(env: Ctx["env"], gameId: string, playerId: string, items?: Set<string>): Promise<string[]> {
  try {
    const row: any = await env.DB.prepare("SELECT item_order FROM player_item_order WHERE game_id = ? AND player_id = ?").bind(gameId, playerId).first();
    const a = row ? JSON.parse(row.item_order) : [];
    return Array.isArray(a) ? a.filter((x) => typeof x === "string" && (!items || items.has(x))) : [];
  } catch (e) { console.error("item order: could not read the saved order:", e); return []; }
}

/** @rule 702.1 */
export const post = async (ctx: Ctx) => {
  const { env, request } = ctx;
  const game = ctx.data.game!;
  const player = await getPlayer(env, request, game);
  if (!player) return json({ error: "Log in to play." }, 401);
  const body = await readJson(request);
  const order = body?.order;
  if (!Array.isArray(order) || order.length > ORDER_MAX || !order.every((x: unknown) => typeof x === "string" && x.length > 0 && x.length <= 40)) return json({ error: `Send the order as a list of at most ${ORDER_MAX} item ids.` }, 400);
  if (new Set(order).size !== order.length) return json({ error: "Each item can be in the order once." }, 400);
  const items = new Set(itemEntriesOf(game).map((e: any) => e.id));
  if (order.some((x: string) => !items.has(x))) return json({ error: "That order names something that is not an item." }, 400);
  if (!hasSitePanels(game)) return json({ error: "There is no Inventory Bar to arrange." }, 409);
  const shown = sitePanelsOf(game, await boardContext(env, game), { ref: player.id });
  if (!shown.some((p: any) => p.panel === "inventory-bar")) return json({ error: "There is no Inventory Bar to arrange." }, 409);
  await env.DB.prepare(
    `INSERT INTO player_item_order (game_id, player_id, item_order, updated_at) VALUES (?, ?, ?, ?)
     ON CONFLICT (game_id, player_id) DO UPDATE SET item_order = excluded.item_order, updated_at = excluded.updated_at`,
  ).bind(game.id, player.id, JSON.stringify(order), nowIso()).run();
  return json({ order });
};
