// Capability: where each player's piece has moved to, across days (rule 504.2). Storage: none of its own: it reads History's own-move lines (events kind 'piece_moved', written by every move). Adds: ctx.visitsTo(player, tile) and `day` on each ctx.catalog entry.
// Read-only: no hook, no effect. A rule counts "found 3 times" from it. A visit is a living or dead player's piece arriving on a tile by ITS OWN move (a Ghost shoved by a night rule, or any move effect, is not one).
// The list is what had happened BEFORE the action being checked (the action's own move is not in it yet), so a rule that counts this move adds 1.

/** The days (game days, oldest first) on which the player's piece moved onto the tile by its own move, once per move (a player who moved there twice on one day has the day twice). @rule 504.2 */
export const visitDays = (visits, player, tile) => {
  if (!tile || typeof tile !== "object" || !Number.isInteger(tile.x) || !Number.isInteger(tile.y) || !(tile.z === undefined || Number.isInteger(tile.z))) throw new Error("visitsTo needs a tile {x, y, z}");
  return visitDaysOf(visits, player, tile);
};
/** @rule 504.2 */
const visitDaysOf = (visits, player, tile) => (visits ?? []).filter((v) => v.player === player && v.x === tile?.x && v.y === tile?.y && (v.z ?? 0) === (tile?.z ?? 0)).map((v) => v.day);

export default {
  name: "visits",
  sentence: "ctx.visitsTo(player, {x, y, z}) lists the days, oldest first, on which that player's piece moved onto that tile by its own move (once per move, every earlier day and today's earlier moves, not the move being checked), so a rule can count how many times a player has been somewhere (\"found it 3 times\"); a piece shoved by a rule is not a visit; and each ctx.catalog entry carries `day`, the game day whose night made it (null, or 0 in a test fixture, for an entry nothing made), so a rule can count only the visits after the entry existed (504.2).",
  storage: null,
  hooks: {},
  effects: {},
  /** @rule 504.2 */
  catalogEntry: (e) => ({ day: Number.isInteger(e.day) ? e.day : null }),
  /** @rule 504.2 */
  ctxFns: (o) => ({ visitsTo: (player, tile) => visitDays(o.visits, player, tile) }),
};
