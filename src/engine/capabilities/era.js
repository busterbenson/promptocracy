// Capability: the Era in play now, as a record rule code can read (rule 402.1). No storage of its own: it reads the open row of eras (migration 0011). Adds: ctx.era. Read-only: no hook, no effect.
// It is on the board context and the night board's rules; the light context (the turn guard, the Champion's powers) and the count's own hooks (onEnacted, dayEnd, applyOrder) have none: null there.
// ctx.eraEnded (capability era-ended) is the Era that just ended; ctx.era is the one being played, so a rule can say "the Era number" (Rickshaw's Day Info Card, 405.1) without reading the site.

/** The ctx value for the open eras row, or null: {era, name, champion, startedDay}. champion is the latest Champion's player ref (402.3), null while none has won. @rule 402.1 */
export const eraOf = (row, champion = null) => (row ? { era: row.n, name: row.name ?? null, champion: champion ?? null, startedDay: row.started_day ?? null } : null);

export default {
  name: "era",
  sentence: "ctx.era is the Era being played now, {era, name, champion, startedDay} (the Era's number from 1, its name or null, the player ref of the current Champion or null while nobody has won an Era, and the day it began), or null before day 1; it is read-only and is on the board context (a move, a give, a strike, the site's panels) and in the night's own rules (the night hook), not in the turn guard's light context or in onEnacted and dayEnd, so a rule can show or use the Era number (402.1).",
  storage: null,
  hooks: {},
  effects: {},
  /** @rule 402.1 */
  ctxData: (o) => ({ era: o.era ? { era: o.era.era, name: o.era.name ?? null, champion: o.era.champion ?? null, startedDay: o.era.startedDay ?? null } : null }),
};
