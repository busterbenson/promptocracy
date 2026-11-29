// Rule 708, Start pack (a TEST FIXTURE for the platform capability `item-grants`; it is not a rule of any real game): each player starts with 3 Pinecones, given as they join (onJoin) or, for a
// player already in the game, at night, once (the same once id, so nobody gets them twice); and each living player gets 1 Flower at the start of every day (a night grant with no once).
import { defineRule, effects, entryMadeBy } from "promptocracy/engine";

export default defineRule({
  rule: 708,
  /** @rule 708.1 */
  onJoin(ctx, player) {
    const pinecone = entryMadeBy(ctx.catalog, "W11", "item");
    return pinecone ? [effects.grant(player.ref, pinecone.id, 3, { once: "start-pack" })] : [];   // 703.4: nothing to act on until the item exists
  },
  /** @rule 708.1, 708.2 */
  night(ctx) {
    const pinecone = entryMadeBy(ctx.catalog, "W11", "item"), flower = entryMadeBy(ctx.catalog, "W4", "item");
    const out = [];
    for (const p of ctx.players) {
      if (p.state !== "living") continue;
      if (pinecone) out.push(effects.grant(p.ref, pinecone.id, 3, { once: "start-pack" }));
      if (flower) out.push(effects.grant(p.ref, flower.id, 1));
    }
    return out;
  },
});
