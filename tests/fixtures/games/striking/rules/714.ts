// Rule 714, Flanking by a move (a TEST FIXTURE for the engine: a rule's afterAction hurt after ANY action, here a move; it is not a rule of any real game): a living player whose move completes a flank takes the last
// heart of a hostile creature at once. Flanked = two living players on opposite sides in a straight line through the creature, each next to it, and the mover is one of the two. A creature with 2 or more hearts is not touched.
// The fixture also names one tile that makes it return a hurt for a creature that isn't on the board, to prove the engine refuses that the way it refuses any bad effect.
import { attr, defineRule, effects } from "promptocracy/engine";

/** The tile whose move makes this fixture return a hurt for creature 999999 (not on the board). @rule 714.1 */
const BAD_TILE = { x: 3, y: -3 };

/** Whether the mover, standing on one side of the creature, has a living player on the opposite side, in a straight line through it. @rule 714.1 */
const flankedBy = (living: any[], mover: any, c: any): boolean =>
  [[1, 0], [0, 1], [1, 1], [1, -1]].some(([dx, dy]) => {
    const sides = [[c.x + dx, c.y + dy], [c.x - dx, c.y - dy]];
    return sides.some(([x, y]) => mover.x === x && mover.y === y) && sides.every(([x, y]) => living.some((p) => p.z === c.z && p.x === x && p.y === y));
  });

export default defineRule({
  rule: 714,
  /** @rule 714.1 */
  afterAction(ctx, actor, action) {
    if (action.kind !== "move") return [];
    const to = action.to;
    if (to.x === BAD_TILE.x && to.y === BAD_TILE.y) return [effects.hurt(999999, 1)];
    // The board as the move leaves it: the mover stands on the destination (ctx is the board before the move).
    const living = ctx.players.filter((p) => p.state === "living").map((p) => (p.ref === actor.ref ? { ...p, x: to.x, y: to.y, z: to.z } : p));
    const mover = living.find((p) => p.ref === actor.ref);
    if (!mover) return [];
    return ctx.creatures
      .filter((c) => c.hearts === 1 && mover.z === c.z && attr(ctx.catalog.find((e) => e.id === c.entry), "temper") === "hostile" && flankedBy(living, mover, c))
      .map((c) => effects.hurt(c.id, 1));
  },
});
