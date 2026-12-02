// Capability: a player gets hearts back (rules 601.1, 601.4). No storage: it changes players.hearts, which is already there. Adds: the `heal` effect.
// The platform decides nothing about WHO or WHEN: a rule does (a Flower picked up, a night next to the House). Never above the most a player can have, never for a player who is not living.
/** The most hearts a player can have: the game's hearts.start (601.1). @rule 601.1 */
export const maxHearts = (settings) => (Number.isSafeInteger(settings?.["hearts.start"]) ? settings["hearts.start"] : 3);

/**
 * How many hearts a heal of `n` really gives a player who has `hearts` now, `max` at most: never above the max (601.1), and none for a player who is not living (a revive is 603.4's, never a heal).
 * @rule 601.1, 603.4
 */
export const healGain = (hearts, n, max, state = "living") => (state !== "living" ? 0 : Math.max(0, Math.min(n, max - hearts)));

export default {
  name: "heal",
  sentence: "A rule can give a living player hearts back with the heal effect (a player ref and 1 to 20 hearts), after an action (a Flower picked up from a tile) or at night: it never takes a player above the most hearts a player can have (hearts.start, 601.1), never revives a player who is not living (603.4), and a heal that changes nothing writes no History line; otherwise History says \"<name> got 1 heart back.\"",
  storage: null,
  hooks: {},
  effects: {
    heal: {
      night: true,
      afterAction: true,
      /** @rule 601.1 */
      validate: (e) => (typeof e.player === "string" && e.player.length > 0 && e.player.length <= 100 && Number.isSafeInteger(e.hearts) && e.hearts >= 1 && e.hearts <= 20 ? null : "heal needs a player and a whole number of hearts from 1 to 20"),
      /** @rule 601.1 */
      make: (player, hearts = 1) => ({ type: "heal", player, hearts }),
    },
  },
};
