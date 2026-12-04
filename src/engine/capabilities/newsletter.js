// Capability: a rule has Gremlin write the game a newsletter (rule 106.1; Rickshaw's The Daily Gremlin, 208.1). Storage: the `newsletters` table (migration 0038), one row a day.
// Adds: the `newsletter` effect, at night only and at most once a night. The effect only OWES the day an issue (a row in the night's own batch, guarded like every night statement); the site
// writes it after the day has opened (src/lib/newsletter.ts), so a slow or failed model never holds the night. The platform decides nothing about WHETHER (a rule does) or what the issue says.
/** The most characters an issue may hold. @rule 106.1 */
export const NEWSLETTER_MAX_CHARS = 1500;
/** How many earlier issues Gremlin reads when he writes the next. @rule 106.1 */
export const NEWSLETTER_PAST_ISSUES = 5;

export default {
  name: "newsletter",
  sentence: "A rule can have Gremlin write the game a newsletter with the newsletter effect (a catalog entry id, the feature whose name is the masthead), at night only and at most once a night: once the night is processed and the next day has opened, the site has Gremlin write one short issue (up to 1500 characters) from what is public about the night (the counted ballot as History shows it and the night's History lines) and the last 5 issues, keeps every issue, and shows the newest at the top of the Summary tab; if Gremlin can't write it (no budget, or three failed tries) that day has no issue and the day is not held (106.1).",
  storage: { migration: "0038_newsletters.sql", table: "newsletters" },
  hooks: {},
  effects: {
    newsletter: {
      night: true,
      afterAction: false,
      /** @rule 106.1 */
      validate: (e) => (typeof e.entry === "string" && e.entry.length > 0 && e.entry.length <= 40 ? null : "newsletter needs a catalog entry"),
      /** @rule 106.1 */
      make: (entry) => ({ type: "newsletter", entry }),
    },
  },
};
