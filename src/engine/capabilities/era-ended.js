// Capability: the Era that ended this night (rule 402.3). No storage of its own: it reads the eras row the night's count closed (migration 0011). Adds: ctx.eraEnded.
// Read-only: no hook, no effect. The night's rules run AFTER the step that applies 402.3 (the count, 402's dayEnd, which closes the Era), so every night rule sees it from its first line:
// a rule that does something "when an Era ends" (W14, rule 614: both Mole Holes close) reads ctx.eraEnded in its `night` and acts that night. A night where no Era ended gives null.

/** The ctx value for an eras row the night closed, or null: {era, name, champion, day}. @rule 402.3 */
export const eraEndedOf = (row) => (row ? { era: row.n, name: row.name ?? null, champion: row.champion_id ?? null, day: row.ended_day } : null);

export default {
  name: "era-ended",
  sentence: "ctx.eraEnded is the Era that ended this night, {era, name, champion, day} (the Era's number, its name or null, the Champion's player ref, the day number), or null on a night no Era ended; the step that applies 402.3 runs before every night rule, so a rule's night code sees it and can act when an Era ends (for example remove a structure with the remove effect). It is read-only and empty outside the night.",
  storage: null,
  hooks: {},
  effects: {},
  /** @rule 402.3 */
  ctxData: (o) => ({ eraEnded: o.eraEnded ? { era: o.eraEnded.era, name: o.eraEnded.name ?? null, champion: o.eraEnded.champion ?? null, day: o.eraEnded.day } : null }),
};
