// Rule 711, First Flower (a TEST FIXTURE for the platform capability `today`, and for the points effect after an action; it is not a rule of any real game): the first living player each day to give a Flower to a
// hostile creature gets 3 points. "First" is read from ctx.today.gives, which lists what every player gave today before this give.
import { attr, defineRule, effects, entryMadeBy } from "promptocracy/engine";

export default defineRule({
  rule: 711,
  /** @rule 711.1 */
  afterAction(ctx, actor, action: any) {
    if (action.kind !== "give_creature") return [];
    const flower = entryMadeBy(ctx.catalog, "W4", "item"), c = ctx.creatures.find((x) => x.id === action.creature), me = ctx.players.find((p) => p.ref === actor.ref);
    if (!flower || action.entry !== flower.id || !c || !me || me.state !== "living") return [];
    /** A creature entry whose temper is hostile. @rule 711.1 */
    const hostile = (entry: string) => attr(ctx.catalog.find((e) => e.id === entry), "temper") === "hostile";
    if (!hostile(c.entry)) return [];
    const earlier = ctx.today.gives.some((g: any) => g.entry === flower.id && g.to.creature !== undefined && hostile(g.to.entry));
    return earlier ? [] : [effects.points(actor.ref, 3, "the first Flower to a hostile creature today (711.1)")];
  },
});
