// Rule 711, Flowers on avatars (a TEST FIXTURE for the platform capability `avatar-marks`; it is not a rule of any real game): a living player who gave a Flower (the item W4 made) to a creature today is drawn
// with that flower on their avatar. It reads ctx.today.gives, which is empty again when the next day begins, so "until the next day" needs nothing stored.
import { defineRule, entryMadeBy } from "promptocracy/engine";

export default defineRule({
  rule: 711,
  /** @rule 711.1 */
  avatarMarks(ctx, player) {
    const flower = entryMadeBy(ctx.catalog, "W4", "item");
    if (!flower || player.state !== "living") return undefined;     // 703.4: nothing to act on until the Flower is in the catalog
    return ctx.today.gives.some((g) => g.giver === player.ref && g.entry === flower.id && g.to.creature !== undefined) ? [flower.id] : undefined;
  },
});
