// Rule 707, Flowers for creatures (a TEST FIXTURE for the platform capability `creature-items`; it is not a rule of any real game): a living player next to a creature can give it a Flower
// (the item W4 made). A hostile creature eats the Flower and loses 1 heart; a neutral creature (no temper, 602.1) keeps it. The site moves the item (the giver loses one, the creature holds one more).
import { attr, defineRule, effects, entryMadeBy, refuse } from "promptocracy/engine";

export default defineRule({
  rule: 707,
  /** @rule 707.1 */
  giveCreature(ctx, giver, creature, entry) {
    const flower = entryMadeBy(ctx.catalog, "W4", "item");
    if (!flower || entry !== flower.id) return undefined;          // 703.4: nothing to act on; other items aren't this rule's
    const me = ctx.players.find((p) => p.ref === giver.ref), c = ctx.creatures.find((x) => x.id === creature);
    if (!me || me.state !== "living") return refuse("Only a living player can give a Flower (707.1).", 403);
    if (!c) return refuse("That creature isn't on the board.", 409);
    if (me.z !== c.z || Math.max(Math.abs(me.x - c.x), Math.abs(me.y - c.y)) !== 1) return refuse("You need to be next to it (707.1).", 409);
    return null;
  },
  /** @rule 707.1 */
  afterAction(ctx, _actor, action) {
    if (action.kind !== "give_creature") return [];
    const flower = entryMadeBy(ctx.catalog, "W4", "item"), c = ctx.creatures.find((x) => x.id === action.creature);
    if (!flower || action.entry !== flower.id || !c) return [];
    const temper = attr(ctx.catalog.find((e) => e.id === c.entry), "temper");
    return temper === "hostile" ? [effects.eat(c.id, flower.id), effects.hurt(c.id, 1)] : [];   // 602.1: no temper is neutral, it keeps the Flower
  },
});
