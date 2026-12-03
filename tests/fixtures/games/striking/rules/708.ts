// Rule 708, Striking (a TEST FIXTURE for the platform capability `creature-strike`; it is not a rule of any real game): a living player next to a hostile creature can strike it and it loses 1 heart,
// except its last heart, which goes only while two living players flank it (605.1 in a real game; written out here because a module may import only the engine). A creature that isn't hostile can't be struck.
import { attr, defineRule, effects, refuse } from "promptocracy/engine";

type Pos = { x: number; y: number; z: number };

/** Next to means 1 step away, diagonals included, on the same level. @rule 708.1 */
const nextTo = (a: Pos, b: Pos) => a.z === b.z && Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y)) === 1;

/** Whether two living players stand on opposite sides of the creature, each next to it. @rule 708.1 */
const flanked = (ctx: any, c: Pos): boolean => {
  const living = ctx.players.filter((p: any) => p.state === "living" && p.z === c.z);
  /** Is a living player on this tile? @rule 708.1 */
  const at = (x: number, y: number) => living.some((p: any) => p.x === x && p.y === y);
  return [[1, 0], [0, 1], [1, 1], [1, -1]].some(([dx, dy]) => at(c.x + dx, c.y + dy) && at(c.x - dx, c.y - dy));
};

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
    const lastHeart = typeof c.hearts === "number" && c.hearts <= 1;
    return !lastHeart || flanked(ctx, c) ? [effects.hurt(c.id, 1)] : [];
  },
});
