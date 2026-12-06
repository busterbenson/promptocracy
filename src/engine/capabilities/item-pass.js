// Capability: a rule passes an item from one player to another without a give action (rule 704.1). Storage: tables player_items and item_moves (migration 0027; item_moves takes kind 'move' since 0035).
// Adds: the `moveItem` effect, at night. The platform decides nothing about WHICH item, FROM whom or TO whom: a rule does. Unlike a give it is not the giver's choice, so it uses no turn and is not
// counted as a give (a day's gives, ctx.today.gives, never include it); it is logged in item_moves and History says "<from> passed <an item> to <to>."

import { gainedOn, lostOldest } from "./item-use.js";

/**
 * The op the night's board writes for a moveItem effect, applied to the in-memory players `P` (a Map by ref): the item must be an item of the catalog, `from` must hold one, `to` must be a
 * different player of the game. Refused (thrown), never dropped, so a rule can't pass its tests with an effect that would do nothing. @rule 704.1
 */
export function passOp(e, P, catalog, n = null) {
  const entry = catalog.find((x) => x.id === e.entry);
  if (!entry || entry.kind !== "item") throw new Error(`moveItem: ${e.entry} is not an item entry of the catalog`);
  const from = P.get(e.from), to = P.get(e.to);
  if (!from) throw new Error(`moveItem: no player ${e.from}`);
  if (!to) throw new Error(`moveItem: no player ${e.to}`);
  if (from === to) throw new Error("moveItem: an item can't be passed to the player who holds it");
  if ((from.items[entry.id] ?? 0) < 1) throw new Error(`moveItem: ${e.from} holds no ${entry.id}`);
  from.items[entry.id] -= 1;
  if (from.items[entry.id] === 0) delete from.items[entry.id];
  to.items[entry.id] = (to.items[entry.id] ?? 0) + 1;
  lostOldest(from, entry.id);   // the oldest unit leaves and the receiver's new one is acquired tonight (capability item-use: acquired stays in step with items)
  gainedOn(to, entry.id, 1, n ?? 0);
  return { op: "item_moved", entry: entry.id, from: from.ref, to: to.ref, rule: e.rule ?? null };
}

export default {
  name: "item-pass",
  sentence: "A rule can pass one item from one player to another at night with the moveItem effect (an item entry, the player who holds it and the player who gets it, two different players), without a give action: it uses no one's turn, is not a give (ctx.today.gives never lists it), is logged with the item moves and History says who passed it to whom; the holder may be dead (so a rule can free an item stuck with a dead player), and the player who gets it holds it when the next day begins and the next night rule sees it in ctx.players[i].items (704.1).",
  storage: { migration: "0027_player_items.sql", table: "item_moves" },
  hooks: {},
  effects: {
    moveItem: {
      night: true,
      /** @rule 704.1 */
      validate: (e) => (typeof e.entry === "string" && e.entry.length > 0 && e.entry.length <= 40 && typeof e.from === "string" && e.from.length > 0 && e.from.length <= 100 && typeof e.to === "string" && e.to.length > 0 && e.to.length <= 100 && e.from !== e.to
        ? null : "moveItem needs an item entry and two different players, the one who holds it (from) and the one who gets it (to)"),
      /** @rule 704.1 */
      make: (entry, from, to) => ({ type: "moveItem", entry, from, to }),
    },
  },
};
