// Rule 508, Windfall (a fixture rule for night points, not part of any game): each night the first living player gets 100 points (this game's eras.points_to_win), and
// the night's log says so. Night points count toward the Era (402.2) as the count's do, even on a night nothing was enacted.
import { defineRule, effects } from "promptocracy/engine";

export default defineRule({
  rule: 508,
  /** @rule 508.1 */
  night(ctx) {
    const p = ctx.players.find((q) => q.state === "living");
    return p ? [effects.log("A windfall blew in (508.1)."), effects.points(p.ref, 100, "a windfall (508.1)")] : [];
  },
});
