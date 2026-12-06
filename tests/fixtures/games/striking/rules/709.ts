// Rule 709, Punching (a TEST FIXTURE for the platform capability `player-strike`; it is not a rule of any real game): a living player next to another living player can punch them, and they lose 1 heart. A player
// punches once a day: ctx.today.strikes lists every strike so far today, so a strike of a creature (rule 708) counts as that punch. The last heart goes too: the fixture proves a player at 0 hearts is dead.
import { defineRule, effects, refuse } from "promptocracy/engine";

type Pos = { x: number; y: number; z: number };

/** Next to means 1 step away, diagonals included, on the same level. @rule 709.1 */
const nextTo = (a: Pos, b: Pos) => a.z === b.z && Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y)) === 1;

export default defineRule({
  rule: 709,
  /** @rule 709.1 */
  strikePlayer(ctx, striker, target) {
    const me = ctx.players.find((p) => p.ref === striker.ref), o = ctx.players.find((p) => p.ref === target);
    if (!me || me.state !== "living") return refuse("Only a living player can punch (709.1).", 403);
    if (!o || o.state !== "living") return refuse("You can punch only a living player (709.1).", 409);
    if (!nextTo(me, o)) return refuse("You need to be next to them (709.1).", 409);
    if (ctx.today.strikes.some((s) => s.striker === striker.ref)) return refuse("You have already punched today (709.1).", 409);
    return null;
  },
  /** @rule 709.1 */
  afterAction(_ctx, _actor, action) {
    return action.kind === "strike_player" && action.target ? [effects.hurtPlayer(action.target, 1)] : [];
  },
});
