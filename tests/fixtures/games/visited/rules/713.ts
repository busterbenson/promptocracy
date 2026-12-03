// Rule 713, The Toad (a TEST FIXTURE for the platform capabilities `private-card` and `visits`; it is not a rule of any real game): the secret tile of the Toad (W30) is 2N 2E. A living player who
// moves onto it is shown a card of the Toad with a limerick, privately (showCard); the third find, counting only visits after the Toad was made (the entry's `day`), gives 10 points, once. Each
// night the first living player is shown a card as well (the night path of showCard).
import { defineRule, effects, entryMadeBy } from "promptocracy/engine";

/** The Toad's secret tile. @rule 713.1 */
export const SECRET = { x: 1, y: 1, z: 0 };
/** The finds the points need. @rule 713.2 */
export const FINDS_NEEDED = 3;
/** The Toad's limerick. @rule 713.1 */
export const LIMERICK = "A toad on a tile sat still,\nAnd waited, as toads often will;\nHe said, 'Do not hurry,\nThere's no need to worry',\nand you didn't, and so you are here still.";

export default defineRule({
  rule: 713,
  /** @rule 713.1, 713.2 */
  afterAction(ctx, actor, action: any) {
    if (action.kind !== "move" || !action.to || action.to.x !== SECRET.x || action.to.y !== SECRET.y || (action.to.z ?? 0) !== SECRET.z) return [];
    const toad = entryMadeBy(ctx.catalog, "W30", "creature"), me = ctx.players.find((p) => p.ref === actor.ref);
    if (!toad || !me || me.state !== "living") return [];
    const out: any[] = [effects.showCard(actor.ref, toad.id, LIMERICK)];
    const finds = ctx.visitsTo(actor.ref, SECRET).filter((d: number) => d > (toad.day ?? 0)).length + 1;
    if (finds === FINDS_NEEDED) out.push(effects.points(actor.ref, 10, "found the Toad 3 times (713.2)"));
    return out;
  },
  /** @rule 713.1 */
  night(ctx) {
    const toad = entryMadeBy(ctx.catalog, "W30", "creature"), first = ctx.players.find((p) => p.state === "living");
    return toad && first ? [effects.showCard(first.ref, toad.id, "A night card.")] : [];
  },
});
