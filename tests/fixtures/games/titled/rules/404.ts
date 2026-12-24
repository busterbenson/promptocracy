// Rule 404, How the game ends. After a night in which someone died, once all the night's bites are done: one living player left = Last one standing
// (404.3), none = Everyone dead (404.4). Paradox (404.2) is a moderator's ruling, not decided here. A game with several living players goes on.
// As the night closes, after the Era is decided (nightEnd, capability game-end): the Champion when the night began wins the Era again = Title defended (404.5);
// the winner of the Era just before wins this one = Back to back (404.6). A fixture shaped like Rickshaw's 404 (P123, P134, P140).
import { defineRule, effects } from "promptocracy/engine";

export default defineRule({
  rule: 404,
  /** @rule 404.3, 404.4 */
  ending(ctx) {
    const living = ctx.players.filter((p) => p.state === "living");
    if (living.length === 1) return effects.gameOver("last_standing", living[0].ref, "was the last one living");
    if (living.length === 0) return effects.gameOver("everyone_dead", null, "everyone died");
    return null;
  },
  /** @rule 404.5, 404.6 */
  nightEnd(_ctx, { won, champion, eras }) {
    if (!won) return [];
    if (won.name === "Boom") throw new Error("a broken ending (the fixture's test of a rule that fails)");
    if (champion === won.winner) return [effects.endGame("Title defended", won.winner, "was the Champion when the night began and won the Era again (404.5)")];
    const before = eras[eras.length - 2];
    if (before && before.champion === won.winner) return [effects.endGame("Back to back", won.winner, "won two Eras in a row (404.6)")];
    return [];
  },
});
