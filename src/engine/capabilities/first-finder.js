// Capability: who first found an item (rule 704.1). No storage of its own: the first finder of an item is the player of its first 'grant' row in item_moves (migration 0027), read by the host. Adds: ctx.firstFinders.
// Read-only: no hook, no effect. A rule asks "is this player the first finder of the item?" with ctx.firstFinders[itemId] === player.ref; an item nobody has been given has no entry.

export default {
  name: "first-finder",
  sentence: "ctx.firstFinders says who first found each item: {item id: player ref} for every item a player has ever been given (the first grant of it, whatever rule made it), so a rule can treat the first finder differently (704.1); an item nobody has been given is not in it.",
  storage: { migration: "0027_player_items.sql", table: "item_moves" },
  hooks: {},
  effects: {},
  /** @rule 704.1 */
  ctxData: (o) => ({ firstFinders: { ...(o.firstFinders ?? {}) } }),
};
