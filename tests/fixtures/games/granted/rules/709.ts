// Rule 709, Treasure (a TEST FIXTURE for the `remove` effect of the capability `structures`; it is not a rule of any real game): the first living player to step onto a Treasure Chest takes it
// off the board and gets 2 Gold coins (a move's afterAction returns a remove and a grant, in one batch: a second player to arrive finds no chest); a Mirage is gone by the next day (the night
// removes it, and the rules that come after see the board without it).
import { defineRule, effects, entryMadeBy, structureAt } from "promptocracy/engine";

export default defineRule({
  rule: 709,
  /** @rule 709.1 */
  afterAction(ctx, actor, action) {
    if (action.kind !== "move" || !action.to) return [];
    const chest = entryMadeBy(ctx.catalog, "W14", "structure"), coins = entryMadeBy(ctx.catalog, "W13", "item");
    const me = ctx.players.find((p) => p.ref === actor.ref);
    if (!chest || !coins || !me || me.state !== "living") return [];   // 703.4: nothing to act on until the entries exist
    const s = structureAt(ctx, action.to.x, action.to.y, action.to.z);
    return s && s.entry === chest.id ? [effects.remove({ structure: s.id }), effects.grant(actor.ref, coins.id, 2)] : [];
  },
  /** @rule 709.2 */
  night(ctx) {
    const mirage = entryMadeBy(ctx.catalog, "W12", "structure");
    return mirage ? ctx.structures.filter((s) => s.entry === mirage.id).map((s) => effects.remove({ structure: s.id })) : [];
  },
});
