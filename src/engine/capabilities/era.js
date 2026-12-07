// Capability: the Era in play now, as a record rule code can read (rule 402.1). No storage of its own: it reads the open row of eras (migration 0011). Adds: ctx.era. Read-only: no hook, no effect.
// ctx.eraEnded (capability era-ended) is the Era that just ended; ctx.era is the one being played, so a rule can say "the Era number" (Rickshaw's Day Info Card, 405.1) without reading the site.

/** The ctx value for the open eras row, or null: {era, name, champion, startedDay}. champion is the latest Champion's player ref (402.3), null while none has won. @rule 402.1 */
export const eraOf = (row, champion = null) => (row ? { era: row.n, name: row.name ?? null, champion: champion ?? null, startedDay: row.started_day ?? null } : null);

export default {
  name: "era",
  sentence: "ctx.era is the Era being played now, {era, name, champion, startedDay} (the Era's number from 1, its name or null, the player ref of the current Champion or null while nobody has won an Era, and the day it began), or null before day 1; it is read-only and is the same in a move, a give, the night's rules and the site's panels, so a rule can show or use the Era number (402.1).",
  storage: null,
  hooks: {},
  effects: {},
  /** @rule 402.1 */
  ctxData: (o) => ({ era: o.era ? { era: o.era.era, name: o.era.name ?? null, champion: o.era.champion ?? null, startedDay: o.era.startedDay ?? null } : null }),
};
