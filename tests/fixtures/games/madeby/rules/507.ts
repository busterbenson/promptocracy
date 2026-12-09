// Rule 507, Stinky tiles (commission W5). A tile whose catalog tile entry is stinky can't be moved onto for the rest of the day
// once a player's piece has moved off it. The game records the tiles pieces left today (ctx.leftToday), and that list is empty
// again when the next day begins (203.1), so the tile opens again the next day.
import { attr, defineRule, refuse } from "promptocracy/engine";

/** The attribute this rule defines (703.1): whether a tile is stinky. A tile without it is not. @rule 507.1 */
export const attributes = [
  { key: "stinky", type: "yesno", kinds: ["tile"], missing: "No", meaning: "Once a player's piece leaves it, it can't be moved onto until the next day (507.1)." },
];

export default defineRule({
  rule: 507,
  /** @rule 507.1 */
  actionAllowed(ctx, _actor, action) {
    if (action.kind !== "move" || !action.to) return null;
    const { x, y, z } = action.to;
    const id = ctx.tiles.get(x, y, z)?.entry;
    if (!id) return null;
    const entry = ctx.catalog.find((e) => e.id === id);
    if (!entry || attr(entry, "stinky") !== true) return null;
    const left = (ctx.leftToday ?? []).some((t) => t.x === x && t.y === y && t.z === z);
    return left ? refuse("That tile is stinky: a piece left it today, so nobody can move onto it until the next day (507.1).", 409) : null;
  },
});
