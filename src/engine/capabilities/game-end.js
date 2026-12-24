// Capability: a rule ends the game as the night closes, after the night decides the Era (rule 404; Rickshaw 404.5 Title defended, 404.6 Back to back and 404.7, P123,
// P134, P140). Until now a game ended only from the `ending` hook, after a night's deaths; an ending that follows from an Era won ("the game ends at the end of that night
// and that player wins") had no place to act, and nothing recorded who was the Champion when the night began. No table of its own: games.ending_name (migration 0044), beside the
// columns 0019 gave the death endings. Adds: the nightEnd hook and the endGame effect, nothing else.
//
// nightEnd(ctx, info) is called ONCE a night, in the batch that closes it (closeEraStatements in src/engine/host.ts), after the night's Era is decided, on every night
// (a quiet one too), and never once the game is over. `info` is {won, champion, eras}: `won` is the Era tonight decided, {era, name, winner, reason}, or null; `champion`
// is the Champion the game recorded when the night began, before tonight's decision (null while nobody has won an Era); `eras` is every ended Era, oldest first,
// {era, name, champion, day}, tonight's included. A rule returns a list holding at most one endGame effect (or nothing); the lowest rule number that returns one
// decides. The platform decides nothing about WHETHER the game ends: a rule does.
//
// endGame {name, player, reason}: the game is marked over that night (games.status 'over', ended_day, ending_name = name, ending_player_id = player), History's last
// line says "The game ended: <name>. <player> wins." (or without a winner), and the existing gates stop play (rule 404.1: no next day opens, every write route
// answers 409, the midnight skips the game). The night's Era is recorded first and the next Era never opens. A rule whose nightEnd throws or returns anything else
// ends nothing: before the deploy deadline the night stays open and is retried, after it the rule is skipped with a History line (rule 107.6), never a guessed ending.

/** The longest ending name. @rule 404 */
export const ENDING_NAME_MAX = 40;
// The built-in endings (src/engine/hooks.js ENDINGS) are the `ending` hook's; a rule's own ending may not take their names.
const BUILT_IN = ["paradox", "last_standing", "everyone_dead"];

/** null, or why an endGame effect is malformed. @rule 404 */
export function endGameProblem(e) {
  const name = typeof e.name === "string" ? e.name.trim() : "";
  if (!name || name.length > ENDING_NAME_MAX || name !== e.name || BUILT_IN.includes(name.toLowerCase())) return `endGame needs the ending's name (1 to ${ENDING_NAME_MAX} characters, not paradox, last_standing or everyone_dead)`;
  if (!(e.player === null || (typeof e.player === "string" && e.player.length > 0 && e.player.length <= 100))) return "endGame needs the winning player's ref, or null when the ending names no winner";
  if (!(typeof e.reason === "string" && e.reason.length > 0 && e.reason.length <= 400)) return "endGame needs a reason";
  return null;
}

export default {
  name: "game-end",
  sentence: "A rule can end the game as the night closes, after the night decides the Era: the nightEnd hook (called once each night, after everything else the night does and after the Era is decided, never once the game is over) is given info.won (the Era tonight decided, {era, name, winner, reason}, or null), info.champion (the Champion recorded when the night began, before tonight's decision, or null) and info.eras (every ended Era, oldest first, {era, name, champion, day}, tonight's included), and returns at most one endGame effect (effects.endGame(name, player, reason): the ending's name, the winning player's ref or null, and why); the lowest rule number that returns one decides, the game is then marked over that night with that ending, day and winner, the night's Era stays recorded and the next Era and day never open, so play stops (404.1). endGame can't be returned by any other hook; the deaths endings stay with the ending hook (game_over).",
  storage: null,   // no table of its own: one column on games, ending_name (migration 0044_named_endings.sql)
  hooks: { nightEnd: { mode: "sequence", wired: true } },
  effects: {
    endGame: {
      night: false,
      afterAction: false,
      validate: endGameProblem,
      /** @rule 404 */
      make: (name, player, reason) => ({ type: "endGame", name, player: player ?? null, reason }),
    },
  },
  /** @rule 404 */
  methods: ({ implementers, call, RuleError, validateEffects }) => ({
    /**
     * The ending the rules give as the night closes (rule 404): the first endGame effect in rule order, tagged with its rule, or null. A rule may return nothing,
     * null or a list of at most one endGame effect; anything else is that rule's error (thrown, never dropped), so a rule can't end a game by accident.
     * `info` is {won, champion, eras} (see the head of this file). @rule 404
     */
    nightEnd(ctx, info) {
      const frozen = deepFreeze(JSON.parse(JSON.stringify({ won: info?.won ?? null, champion: info?.champion ?? null, eras: info?.eras ?? [] })));
      for (const m of implementers("nightEnd")) {
        const r = call(m, "nightEnd", [ctx, frozen]) ?? [];
        const bad = validateEffects(r) ?? (r.length > 1 ? "nightEnd returns at most one effect" : null)
          ?? r.map((e) => (e.type !== "endGame" ? `the ${e.type} effect can't be returned by nightEnd (it takes: endGame)` : null)).find(Boolean);
        if (bad) throw new RuleError(m.rule, "nightEnd", new Error(bad));
        if (r.length) return { ...r[0], rule: m.rule };
      }
      return null;
    },
  }),
};

/** @rule 404 */
function deepFreeze(o) {
  if (o && typeof o === "object" && !Object.isFrozen(o)) { Object.freeze(o); for (const v of Object.values(o)) deepFreeze(v); }
  return o;
}
