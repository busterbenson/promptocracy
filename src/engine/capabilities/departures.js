// Capability: the tiles players' pieces left today (rule 504.2). Storage: table tile_departures (migration 0029). Adds: ctx.leftToday.
// Data only: no hook, no effect. A rule's actionAllowed reads ctx.leftToday to decide; the platform blocks nothing by itself.
export default {
  name: "departures",
  sentence: "The game records the tiles players' pieces left today: ctx.leftToday lists each tile a player's piece moved off by its own move today ({x, y, z, player}, in order), and it is empty again when the next day begins (203.1, 504.2); in the night it holds the day that just ended, so a night rule can act on who moved that day.",
  storage: { migration: "0029_tile_departures.sql", table: "tile_departures" },
  hooks: {},
  effects: {},
  /** @rule 504.2 */
  ctxData: (o) => ({ leftToday: (o.leftToday ?? []).map((t) => ({ x: t.x, y: t.y, z: t.z ?? 0, player: t.player })) }),
};
