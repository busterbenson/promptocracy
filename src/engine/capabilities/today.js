// Capability: what every player did today (rules 504.2, 601.2, 704.1). No storage of its own: it reads item_moves, creature_item_moves and tile_departures (migrations 0027, 0029, 0030) and the strike lines of History (events kinds creature_struck and player_struck). Adds: ctx.today.
// Read-only: no hook, no effect. A rule's afterAction or actionAllowed reads ctx.today to decide ("the first player today to ..."); the platform blocks nothing by itself.
// The list is what had happened BEFORE the action being checked (the action's own give, pick-up or move is not in it yet).

/** One strike, in the shape ctx.today.strikes carries: the striker and what they struck, a player (its ref) or a creature (its id and catalog entry). @rule 601.2 */
const strike = (s) => ({ striker: s.striker, to: s.to.creature !== undefined ? { creature: s.to.creature, entry: s.to.entry } : { player: s.to.player } });

/** One give of an item, in the shape ctx.today.gives carries. @rule 704.1 */
const give = (g) => ({ giver: g.giver, to: g.to.creature !== undefined ? { creature: g.to.creature, entry: g.to.entry } : { player: g.to.player }, entry: g.entry });

export default {
  name: "today",
  sentence: "ctx.today lists what every player did today, oldest first, empty again when the next day begins (in the night it holds the day that just ended) and read before the action being checked (and empty in the turn guard's own may-this-player-act-at-all question, which has no board): today.gives (each give of an item, {giver, entry, to: {player} for a give to a player, or {creature, entry} for a give to a creature on the board, with the creature's catalog entry}), today.pickups (each item a rule gave a player after an action, such as a Flower picked up from a tile: {player, entry}) today.moves (each tile a player's piece left by its own move: {player, from: {x, y, z}}) and today.strikes (each strike so far today, of a player or of a creature: {striker, to: {player} | {creature, entry}}), so a rule can say \"the first living player each day to give a Flower to a hostile creature\" ; a rule's afterAction may also give a player points with the points effect (401.1), and the site checks that no other creature give landed meanwhile (504.2, 704.1).",
  storage: null,
  hooks: {},
  effects: {},
  /** @rule 704.1 */
  ctxData: (o) => ({
    today: {
      gives: (o.today?.gives ?? []).map(give),
      pickups: (o.today?.pickups ?? []).map((p) => ({ player: p.player, entry: p.entry })),
      moves: (o.today?.moves ?? []).map((m) => ({ player: m.player, from: { x: m.from.x, y: m.from.y, z: m.from.z ?? 0 } })),
      strikes: (o.today?.strikes ?? []).map(strike),
    },
  }),
};
