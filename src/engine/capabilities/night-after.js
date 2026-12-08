// Capability: a night rule can act after the higher-numbered night rules (rule 602.6). No storage, no effect of its own. Adds: the `nightAfter` hook.
// The night's rules act one at a time, lowest rule number first (602.6), so a rule's `night` can never come after a higher-numbered rule's. `nightAfter` is the same hook run in a second
// pass: every rule's `night` runs first (in rule order, each on the board the one before left), then every rule's `nightAfter` (in rule order, on the board the last `night` left). It
// returns the same effects `night` returns, and a rule may have both. The platform decides nothing about WHAT acts late or why: that is the rule's text (a heal after the bites).
export default {
  name: "night-after",
  sentence: "A rule can act at night after the higher-numbered night rules have: its nightAfter hook is the night hook run in a second pass (the same ctx and info, the same effects), so every rule's night hook runs first, lowest rule number first, and then every rule's nightAfter hook, lowest rule number first, each on the board the one before it left, so a heal can come after the bites that a higher-numbered rule makes (602.6).",
  storage: null,
  hooks: {
    nightAfter: { mode: "sequence", wired: true },
  },
  effects: {},
};
