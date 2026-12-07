// Rule 712, Shade (a TEST FIXTURE for the platform's `variant` option of the `place` effect; it is not a rule of any real game): each night a Shade (W20, a 1 by 1 structure) is placed on the tile of the first living
// player, even though that player's piece stands there, unless a structure is already on it, in a random one of the entry's saved drawings (the Era Dice's way: Math.floor(ctx.rng() * entry.drawings)).
import { defineRule, effects, entryMadeBy, structureAt } from "promptocracy/engine";

export default defineRule({
  rule: 712,
  /** @rule 712.1 */
  night(ctx) {
    const shade = entryMadeBy(ctx.catalog, "W20", "structure");
    const me = ctx.players.find((p) => p.state === "living");
    if (!shade || !me || structureAt(ctx, me.x, me.y, me.z)) return [];   // 703.4: nothing to act on until the entry exists
    return [effects.place(shade.id, { x: me.x, y: me.y, z: me.z }, { under: true, variant: Math.floor(ctx.rng() * shade.drawings) })];
  },
});
