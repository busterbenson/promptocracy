// Rule 508, Windfall (a fixture rule for night points, not part of any game; like Rickshaw's 401.2, Charlie's +5): each night the living player with the most
// points gets 5 points (the first of them on a tie), and the night's log says so.
import { defineRule, effects } from "promptocracy/engine";

export default defineRule({
  rule: 508,
  /** @rule 508.1 */
  night(ctx) {
    const living = ctx.players.filter((q) => q.state === "living");
    const p = living.reduce((a, q) => ((q.score ?? 0) > (a?.score ?? 0) ? q : a ?? q), null as any);
    return p ? [effects.log("A windfall blew in (508.1)."), effects.points(p.ref, 5, "a windfall (508.1)")] : [];
  },
});
