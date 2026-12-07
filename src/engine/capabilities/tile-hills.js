// Capability: how many hills a tile has (rules 523.1, 524.1, 527.1). Storage: tiles.hills (migration 0041), NULL = the game has no count for the tile. Adds: `hills` on a chart effect's tile
// (written once, when the tile is newly charted, like its entry) and on every tile of ctx.tiles (get, list), and `hills` on each tile of GET /api/board.
// No hook and no effect of its own: the chart effect already exists. The platform decides nothing about what a hill is or what the number does (how high a stack may be, what a step onto it costs):
// that is the game's rules, which read ctx.tiles.get(x, y, z).hills. A tile charted before this has null; a rule reads null as it needs (a game's own rule counts a Grassy Hill tile as 1 and any other as 0).

export default {
  name: "tile-hills",
  sentence: "A rule can record how many hills a tile has: the chart effect's tile takes hills (a whole number 0 to 20, kept only when the tile is newly charted, like its entry), and every tile on ctx.tiles (get, list) and on the board carries hills, null where the game has no count (a tile charted before, or without one), so a rule can stack hills higher than 1 and compare the heights of neighboring tiles (501).",
  storage: null,   // the column tiles.hills (migration 0041_tile_hills.sql) is added to the existing table, so there is no table of its own to declare
  hooks: {},
  effects: {},
};
