// Rule 711, The Day Info Card (a TEST FIXTURE for the platform capability `site-panels`; it is not a rule of any real game): while the Day Info Card (W22) is in the catalog it turns the card on for every signed-in
// player, with a moon emoji, the Era number from ctx.era (capability era), the day number and the rules active because of the moon (the sitePanels hook's info.moonRules).
import { defineRule, entryMadeBy } from "promptocracy/engine";

/** The Day Info Card feature (W22), or undefined while it is not in the catalog (703.4). @rule 711.1 */
const card = (ctx: { catalog: any[] }) => entryMadeBy(ctx.catalog, "W22", "feature");

export default defineRule({
  rule: 711,
  /** @rule 711.1 */
  sitePanels(ctx, _viewer, info) {
    const f = card(ctx);
    if (!f) return undefined;
    return [{ panel: "day-info-card", entry: f.id, emoji: "🌓", era: ctx.era?.era ?? null, day: ctx.day, rules: info.moonRules.filter((r) => r.active).map((r) => r.rule) }];
  },
});
