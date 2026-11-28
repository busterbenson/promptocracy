// Fixture rule 510 (test only): a move onto a Bog tile (T2) is refused on the day a piece moved off it. It exists to exercise the capability
// `departures` (ctx.leftToday); the commission's real rule is written by the night builder.
import { defineRule, refuse } from "promptocracy/engine";

export default defineRule({
  rule: 510,
  /** @rule 504.2, 510.1 */
  actionAllowed(ctx, _actor, action) {
    if (action.kind !== "move" || !action.to) return null;
    const { x, y, z } = action.to;
    if (ctx.tiles.get(x, y, z)?.entry !== "T2") return null;
    return ctx.leftToday.some((t) => t.x === x && t.y === y && t.z === z) ? refuse("That tile stinks until tomorrow (510.1).", 409) : null;
  },
});
