// Rule 523, Hills (a TEST FIXTURE for the platform capabilities `tile-hills` and `step-guard`; it is not a rule of any real game; fixture rule 504 charts each new tile with 2 hills): a creature can step onto a tile only if its hills are at most 1 above or below the hills of the tile it steps from (a tile with no count is 0).
import { defineRule, refuse } from "promptocracy/engine";

/** The hills of a tile, 0 where the game has no count. @rule 523.1 */
const hillsAt = (ctx: any, x: number, y: number, z: number): number => ctx.tiles.get(x, y, z)?.hills ?? 0;

export default defineRule({
  rule: 523,
  /** A creature's step onto a tile whose hills differ from its own tile's by more than 1 is refused. @rule 523.1 */
  stepAllowed(ctx: any, creature: any, to: any) {
    return Math.abs(hillsAt(ctx, to.x, to.y, to.z) - hillsAt(ctx, creature.x, creature.y, creature.z)) > 1 ? refuse("That hill is more than 1 higher or lower than the tile it steps from (523.1).", 409) : null;
  },
});
