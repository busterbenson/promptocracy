// Rule 709, Treasure chest (a TEST FIXTURE for the platform capability `structure-action`; it is not a rule of any real game): a living player next to a Treasure Chest (W14), or on it, can open it
// without moving: the chest leaves the board and they get 2 Gold coins (W13). It also offers "polish" (allowed in the same place; 1 Gold coin and the chest STAYS, so a rule that pays and keeps the structure, as a die does,
// is what the same-action race test uses) and "shake", which no rule allows, so the day shows a disabled button with its reason. A player who is far
// away is refused with a reason; any other verb is not about this rule (undefined), so the game's default deny answers.
import { defineRule, effects, entryMadeBy, refuse } from "promptocracy/engine";

type Pos = { x: number; y: number; z: number };
/** Next to or on it: within 1 step of any tile of the footprint, diagonals included, on its level. @rule 709.1 */
const reaches = (p: Pos, s: Pos & { w: number; h: number }) => p.z === s.z && p.x >= s.x - 1 && p.x <= s.x + s.w && p.y >= s.y - 1 && p.y <= s.y + s.h;

export default defineRule({
  rule: 709,
  /** @rule 709.1 */
  structureVerbs(ctx, structure) {
    const chest = entryMadeBy(ctx.catalog, "W14", "structure");
    return chest && structure.entry === chest.id ? ["open", "shake", "polish"] : undefined;
  },
  /** @rule 709.1 */
  structureAction(ctx, actor, structure, verb) {
    const chest = entryMadeBy(ctx.catalog, "W14", "structure");
    if (!chest || structure.entry !== chest.id) return undefined;   // 703.4: nothing to act on until the entry exists
    if (verb === "shake") return refuse("A shaken chest stays shut (709.2).", 409);
    if (verb !== "open" && verb !== "polish") return undefined;
    const me = ctx.players.find((p) => p.ref === actor.ref);
    if (!me || me.state !== "living") return refuse("Only a living player can open the chest (709.1).", 403);
    if (!reaches(me, structure)) return refuse("You need to be next to the chest (709.1).", 409);
    return null;
  },
  /** @rule 709.1 */
  afterAction(ctx, actor, action) {
    if (action.kind !== "structure_action" || (action.verb !== "open" && action.verb !== "polish")) return [];
    const coins = entryMadeBy(ctx.catalog, "W13", "item");
    if (!coins || action.structure === undefined) return [];
    return action.verb === "open" ? [effects.remove({ structure: action.structure }), effects.grant(actor.ref, coins.id, 2)] : [effects.grant(actor.ref, coins.id, 1)];
  },
});
