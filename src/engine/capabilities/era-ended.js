// Capability: the Era that ended since the last night's board (rule 402.3). No storage of its own: it reads the eras row (migration 0011). Adds: ctx.eraEnded.
// Read-only: no hook, no effect. The Era is decided once a night, as the night closes, after that night's board (closeEraStatements in src/engine/host.ts; Buster,
// 2026-12-06: "the era end only at the end of all the night's actions"), so the NEXT night's rules see it from their first line (or tonight's, for an Era a landing
// ended during the day): a rule that does something "when an Era ends" (W14, rule 614: both Mole Holes close) reads ctx.eraEnded in its `night`. Otherwise null.

/** The ctx value for an eras row the night closed, or null: {era, name, champion, day}. @rule 402.3 */
export const eraEndedOf = (row) => (row ? { era: row.n, name: row.name ?? null, champion: row.champion_id ?? null, day: row.ended_day } : null);

export default {
  name: "era-ended",
  sentence: "ctx.eraEnded is the Era that ended since the last night's rules ran, {era, name, champion, day} (the Era's number, its name or null, the Champion's player ref, the day it ended), or null when none did; an Era is decided as its night closes, after that night's rules ran (402.3), so the next night's rules see it, and a rule's night code can act when an Era ends (for example remove a structure with the remove effect). It is read-only and empty outside the night.",
  storage: null,
  hooks: {},
  effects: {},
  /** @rule 402.3 */
  ctxData: (o) => ({ eraEnded: o.eraEnded ? { era: o.eraEnded.era, name: o.eraEnded.name ?? null, champion: o.eraEnded.champion ?? null, day: o.eraEnded.day } : null }),
};
