// Rule 708, Striking (a TEST FIXTURE for the platform capability `creature-strike`; it is not a rule of any real game): a living player next to a hostile creature can strike it and it loses 1 heart,
// its last heart included, and each living player next to a creature that dies gets 3 points (605.2 in a real game; written out here because a module may import only the engine). A creature that isn't hostile can't be struck.
import { attr, defineRule, effects, refuse } from "promptocracy/engine";

type Pos = { x: number; y: number; z: number };

/** Next to means 1 step away, diagonals included, on the same level. @rule 708.1 */
const nextTo = (a: Pos, b: Pos) => a.z === b.z && Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y)) === 1;

/** A creature's temper is hostile only when its entry says so. @rule 708.1 */
const isHostile = (ctx: any, c: any) => attr(ctx.catalog.find((e: any) => e.id === c.entry), "temper") === "hostile";

export default defineRule({
  rule: 708,
  /** @rule 708.1 */
  strikeCreature(ctx, striker, creature) {
    const me = ctx.players.find((p) => p.ref === striker.ref), c = ctx.creatures.find((x) => x.id === creature);
    if (!me || me.state !== "living") return refuse("Only a living player can strike a creature (708.1).", 403);
    if (!c) return refuse("That creature isn't on the board.", 409);
    if (!isHostile(ctx, c)) return refuse("You can strike only a hostile creature (708.1).", 409);
    if (!nextTo(me, c)) return refuse("You need to be next to it (708.1).", 409);
    return null;
  },
  /** @rule 708.1 */
  afterAction(ctx, _actor, action) {
    if (action.kind !== "strike") return [];
    const c = ctx.creatures.find((x) => x.id === action.creature);
    if (!c || typeof attr(ctx.catalog.find((e) => e.id === c.entry), "hearts") !== "number") return [];   // 601.2: a creature with no hearts can't lose any
    const out: any[] = [effects.hurt(c.id, 1)];
    if (typeof c.hearts === "number" && c.hearts <= 1) {
      const name = ctx.catalog.find((e) => e.id === c.entry)?.name ?? c.entry;
      for (const p of ctx.players) if (p.state === "living" && nextTo(p, c)) out.push(effects.points(p.ref, 3, `${name} died next to you`));
    }
    return out;
  },
});
