// Rule 713, The Inventory Bar (a TEST FIXTURE for the platform capability `site-panels`; it is not a rule of any real game): while the Inventory Bar (W20) is in the catalog it turns the bar on for every signed-in player.
// What the bar offers (give, use, the targets) is not here: the site asks the give and use rules (706, 710) before it offers a target.
import { defineRule, entryMadeBy } from "promptocracy/engine";

export default defineRule({
  rule: 713,
  /** @rule 713.1 */
  sitePanels(ctx) {
    const f = entryMadeBy(ctx.catalog, "W20", "feature");
    return f ? [{ panel: "inventory-bar", entry: f.id }] : undefined;
  },
});
