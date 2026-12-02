// Rule 710, Warmth (a TEST FIXTURE for the platform capability `heal`; it is not a rule of any real game): a living player who moves gets 1 heart back (afterAction, in the move's batch), and each night the living
// player with the fewest hearts (the first listed on a tie) gets 2 hearts back. The engine caps a heal at the most hearts a player can have and never heals a player who is not living.
import { defineRule, effects } from "promptocracy/engine";

export default defineRule({
  rule: 710,
  /** @rule 710.1 */
  afterAction(ctx, actor, action) {
    const me = ctx.players.find((p) => p.ref === actor.ref);
    return action.kind === "move" && me && me.state === "living" ? [effects.heal(actor.ref, 1)] : [];
  },
  /** @rule 710.2 */
  night(ctx) {
    const living = ctx.players.filter((p) => p.state === "living");
    if (!living.length) return [];
    const weakest = living.reduce((a, b) => (b.hearts < a.hearts ? b : a));
    return [effects.heal(weakest.ref, 2)];
  },
});
