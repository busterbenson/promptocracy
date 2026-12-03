// Capability: a rule shows ONE player a card (rule 701.1). Storage: the existing `notifications` table (migration 0001): a row per player, read only through that player's own session (/api/notifications). Adds: the `showCard` effect.
// Nothing about the card is written to History or any public log: no line, no tile, no recipient. The platform decides nothing about WHO or WHEN (a rule does: a piece standing on a tile, a find) or what the words say (the rule does).
/** The most characters a card's words may hold. @rule 701.1 */
export const CARD_TEXT_MAX = 600;

export default {
  name: "private-card",
  sentence: "A rule can show one player a card with the showCard effect (a player ref, a catalog entry id and up to 600 characters of words, such as a limerick), after an action or at night: only that player ever sees it, in their own notifications, and nothing about it (no words, no tile, no recipient) is written to History or the public log, so a rule can use it for a secret such as a secret tile (701.1).",
  storage: { migration: "0001_init.sql", table: "notifications" },
  hooks: {},
  effects: {
    showCard: {
      night: true,
      afterAction: true,
      /** @rule 701.1 */
      validate: (e) => (typeof e.player === "string" && e.player.length > 0 && e.player.length <= 100 && typeof e.entry === "string" && e.entry.length > 0 && e.entry.length <= 40 && typeof e.text === "string" && e.text.trim().length > 0 && e.text.length <= CARD_TEXT_MAX ? null : `showCard needs a player, a catalog entry and some words (1 to ${CARD_TEXT_MAX} characters)`),
      /** @rule 701.1 */
      make: (player, entry, text) => ({ type: "showCard", player, entry, text }),
    },
  },
};
