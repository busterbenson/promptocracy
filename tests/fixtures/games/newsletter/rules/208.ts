// Rule 208, The Daily Gremlin (a TEST FIXTURE for the platform capability `newsletter`; it is not a rule of any real game): each night, while the feature (W19) is in the catalog, the night hook asks the site for the next
// day's newsletter, under the feature's name. The site writes it after the day opens.
import { defineRule, effects, entryMadeBy } from "promptocracy/engine";

/** The Daily Gremlin feature (W19), or null while it is not in the catalog. @rule 208.1 */
export function dailyGremlinFeature(ctx: { catalog: any[] }): any | null {
  return entryMadeBy(ctx.catalog, "W19", "feature") ?? null;
}

export default defineRule({
  rule: 208,
  /** @rule 208.1 */
  night(ctx) {
    const f = dailyGremlinFeature(ctx);
    return f ? [effects.newsletter(f.id)] : [];
  },
});
