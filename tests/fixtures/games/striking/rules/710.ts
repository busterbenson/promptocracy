// Rule 710, Using an item (a TEST FIXTURE for the platform capability `item-use`; it is not a rule of any real game): from the day after a player got a Pebble they can use it up to get 1 to 5 Flowers back, and a
// Pebble not used by the 5th day after it was acquired is taken away at night. It reads ctx.players[i].acquired (the day each unit they hold was acquired, oldest first) and uses the useItem hook, grant (after the use)
// and the night's take effect.
import { defineRule, effects, refuse } from "promptocracy/engine";

/** The entry used up, and the entry it gives back. @rule 710.1 */
const PEBBLE = "I2", FLOWER = "I1";
/** A Pebble not used by the 5th day after it was acquired goes at night. @rule 710.1 */
const DAYS = 5;

/** The day the player's oldest Pebble was acquired. Module-level helpers read `acquired`, and no exported hook mentions it: the host must load acquisition days anyway (Codex P2, PR 244). @rule 710.1 */
const oldestPebble = (p: any) => p.acquired[PEBBLE]?.[0];
/** How many of the player's Pebbles were acquired DAYS or more days before `day`. @rule 710.1 */
const expiredPebbles = (p: any, day: number) => (p.acquired[PEBBLE] ?? []).filter((d: number) => day - d >= DAYS).length;

export default defineRule({
  rule: 710,
  /** @rule 710.1 */
  useItem(ctx, user, entry) {
    if (entry !== PEBBLE) return undefined;
    const me = ctx.players.find((p) => p.ref === user.ref);
    if (!me || me.state !== "living") return refuse("Only a living player can use a Pebble (710.1).", 403);
    const oldest = oldestPebble(me);
    if (oldest === undefined) return null;   // holds none: the engine says so
    if (!(oldest < (ctx.day ?? 0))) return refuse("You can use a Pebble from the day after you got it (710.1).", 409);
    return null;
  },
  /** @rule 710.1 */
  afterAction(ctx, actor, action) {
    if (action.kind !== "use_item" || action.entry !== PEBBLE) return [];
    return [effects.grant(actor.ref, FLOWER, 1 + Math.floor(ctx.rng() * 5))];
  },
  /** @rule 710.1 */
  night(ctx) {
    return ctx.players.flatMap((p) => {
      const old = expiredPebbles(p, ctx.day ?? 0);
      return old > 0 ? [effects.take(p.ref, PEBBLE, Math.min(old, 20))] : [];
    });
  },
});
