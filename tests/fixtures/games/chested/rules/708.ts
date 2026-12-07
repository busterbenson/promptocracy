// Rule 708, Start pack (a TEST FIXTURE for the platform capability `item-grants`; it is not a rule of any real game): each player starts with 3 Pinecones, given as they join (onJoin) or, for a
// player already in the game, at night, once (the same once id, so nobody gets them twice); and each living player gets 1 Flower at the start of every day (a night grant with no once).
// 708.3 puts a second Mirage on the board at night while one is there: rule 709.2 takes every Mirage away the same night, so the night places and removes one structure
// that never gets a row (the History lines of both are what tests/structure-remove.mjs reads).
import { defineRule, effects, entryMadeBy, structureAt } from "promptocracy/engine";

export default defineRule({
  rule: 708,
  /** @rule 708.1 */
  onJoin(ctx, player) {
    const pinecone = entryMadeBy(ctx.catalog, "W11", "item");
    return pinecone ? [effects.grant(player.ref, pinecone.id, 3, { once: "start-pack" })] : [];   // 703.4: nothing to act on until the item exists
  },
  /** @rule 708.1, 708.2, 708.3 */
  night(ctx) {
    const pinecone = entryMadeBy(ctx.catalog, "W11", "item"), flower = entryMadeBy(ctx.catalog, "W4", "item");
    const out = [];
    const mirage = entryMadeBy(ctx.catalog, "W12", "structure");
    if (mirage && ctx.structures.some((s) => s.entry === mirage.id)) {
      const t = ctx.tiles.list().find((x) => x.z === 0 && !structureAt(ctx, x.x, x.y, x.z));
      if (t) out.push(effects.place(mirage.id, { x: t.x, y: t.y, z: t.z }, { under: true }));
    }
    for (const p of ctx.players) {
      if (p.state !== "living") continue;
      if (pinecone) out.push(effects.grant(p.ref, pinecone.id, 3, { once: "start-pack" }));
      if (flower) out.push(effects.grant(p.ref, flower.id, 1));
    }
    return out;
  },
});
