// Capability: the game day each player joined (rule 512.4's "a player who joined after day 1"). No storage of its own and no migration: the day is derived from what already exists, the player's
// `joined_at` against the days' `starts_at` (the same comparison rule 104.2 makes for who may vote), by the host (`joinedDayOf` in src/engine/host.ts). Adds: ctx.players[i].joinedDay.
// Read-only: no hook, no effect. The platform decides nothing: who gets what for having joined late, and when, is the game's rule.

/**
 * The game day each player joined (rule 512.4; capability `join-day`): the day that was being played when they joined, which is the day `ctx.day` holds in their onJoin; 0 = before day 1 (the
 * game was in setup). Derived from what already exists, no column of its own: the latest day that had started by `joined_at` (the same comparison rule 104.2 makes for who may vote). Joins are refused once a day has ended (the midnight lock), so a join always
 * falls inside the day being played. null when the player row carries no join time (the turn guard's light context). @rule 102.3
 */
export const joinedDayOf = (joinedAt, days) => {
  if (!joinedAt) return null;
  let day = 0;
  for (const d of days) if (d.starts_at <= joinedAt) day = Math.max(day, d.n);
  return day;
};

export default {
  name: "join-day",
  sentence: "Every player in ctx.players has joinedDay, the game day that was being played when they joined (the day ctx.day holds in their onJoin; 0 = they joined before day 1, while the game was in setup; null where the game does not know, as in the turn guard's own board-less question), so a night rule can tell who joined after day 1 and, with a once-grant, give each of them something the first night the rule is in effect (102.3).",
  storage: null,
  hooks: {},
  effects: {},
  /** @rule 102.3 */
  player: (p) => ({ joinedDay: Number.isInteger(p.joinedDay) && p.joinedDay >= 0 ? p.joinedDay : null }),
};
