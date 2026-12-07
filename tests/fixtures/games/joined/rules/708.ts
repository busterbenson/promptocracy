// Rule 708, Late joiners (a TEST FIXTURE for the platform capability `join-day`; it is not a rule of any real game): a player who joined after day 1 gets 1 Flower (W4) the first night
// this rule is in effect, and nobody gets it more than once (a once-grant). It reads the day each player joined from ctx.players[i].joinedDay.
import { defineRule, effects, entryMadeBy } from "promptocracy/engine";

export default defineRule({
  rule: 708,
  /** @rule 708.1 */
  night(ctx) {
    const flower = entryMadeBy(ctx.catalog, "W4", "item");
    if (!flower) return [];   // 703.4: nothing to act on until the item exists
    return ctx.players.filter((p) => p.joinedDay !== null && p.joinedDay > 1).map((p) => effects.grant(p.ref, flower.id, 1, { once: "late-flower" }));
  },
});
