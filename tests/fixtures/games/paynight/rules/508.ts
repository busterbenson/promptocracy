// Rule 508, Windfall (a fixture rule for night points, not part of any game; like Rickshaw's 401.2, Charlie's +5): each night the first living player gets 5 points,
// and the night's log says so. The night's board runs before its payments, so these points pay a Ready commission the same night (803.2).
import { defineRule, effects } from "promptocracy/engine";

export default defineRule({
  rule: 508,
  /** @rule 508.1 */
  night(ctx) {
    const p = ctx.players.find((q) => q.state === "living");
    return p ? [effects.log("A windfall blew in (508.1)."), effects.points(p.ref, 5, "a windfall (508.1)")] : [];
  },
});
