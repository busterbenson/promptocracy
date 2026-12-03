// The two contexts the Worker gives a rule's action hooks, by the options each is made from (src/engine/host.ts lightContext and boardContext). The action simulation
// (moderator/action-sim-child.mjs) builds its contexts from exactly these keys, and moderator/supervisor.test.mjs holds the lists against host.ts's source: a key added to
// the Worker's context (the light context gained `catalog` on 2026-12-02, after a rule that read it there refused every player) fails that test until it is added here.
/** The options of the light context: a context with no board in it (the turn guard, posting a note, the Champion's powers). @rule 202.2 */
export const LIGHT_KEYS = Object.freeze(["day", "now", "settings", "turn", "players", "catalog"]);
/** The options of the board context: a move, a give, naming an item, writing a spell. @rule 501 */
export const BOARD_KEYS = Object.freeze(["day", "now", "settings", "players", "leftToday", "today", "visits", "firstFinders", "itemNames", "spells", "creatures", "structures", "catalog", "tiles", "turn", "rng", "biteRules"]);
/** `o` cut down to `keys`: a context option that is not one of the Worker's is dropped, so the simulation cannot hand a rule more than the Worker does. @rule 107.8 */
export const pick = (keys, o) => Object.fromEntries(keys.map((k) => [k, o[k]]));
