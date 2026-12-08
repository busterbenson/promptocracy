// Capability: a night rule changes the entry of a tile that is already charted (rules 501, 701.1). No storage and no migration: `tiles.entry_id` is already there (migration 0026),
// and until now it was written once, when the tile was charted. Adds: the `retile` effect, at night. The platform decides nothing about WHICH tile or WHICH entry: a rule does (a tile
// a player left becomes their colored Grass, Rickshaw 533.1). Later night rules see the new entry in ctx.tiles on the same night (602.6); the tile's hills are not touched.

/**
 * The op the night's board writes for a retile effect, applied to the tile's entry as the board holds it: the tile must be charted and `entry` must be a tile entry of the catalog.
 * Refused (thrown), never dropped, so a rule can't pass its tests with an effect that would do nothing. A retile to the entry the tile already has changes nothing and returns null
 * (no op, no History line). `current` is the entry the tile has now (null for a blank one). @rule 701.1
 */
export function retileOp(e, catalog, tiles, current) {
  const { x, y, z } = e.tile;
  if (!tiles.has(x, y, z)) throw new Error(`retile: ${x},${y},${z} is not charted`);
  const entry = catalog.find((c) => c.id === e.entry);
  if (!entry || entry.kind !== "tile") throw new Error(`retile: ${e.entry} is not a tile entry of the catalog`);
  if (current === entry.id) return null;
  return { op: "retile", x, y, z, entry: entry.id, from: current ?? null, rule: e.rule ?? null };
}

export default {
  name: "retile",
  sentence: "A rule can change the catalog tile entry of a tile that is already charted at night with the retile effect (a tile {x, y, z} and a tile entry id; a tile that is not charted, or an entry that is not a tile entry of the catalog, is refused): the tile has the new entry when the next day begins and the next night rule sees it in ctx.tiles on the same night, its hills stay as they are, a retile to the entry the tile already has changes nothing and writes no History line, otherwise History says \"<tile> became <entry>.\" (701.1).",
  storage: null,
  hooks: {},
  effects: {
    retile: {
      night: true,
      /** @rule 701.1 */
      validate: (e) => (e.tile && typeof e.tile === "object" && Number.isSafeInteger(e.tile.x) && Number.isSafeInteger(e.tile.y) && Number.isSafeInteger(e.tile.z ?? 0) && typeof e.entry === "string" && e.entry.length > 0 && e.entry.length <= 40
        ? null : "retile needs a tile {x, y, z} and a tile entry id"),
      /** @rule 701.1 */
      make: (tile, entry) => ({ type: "retile", tile: { x: tile.x, y: tile.y, z: tile.z ?? 0 }, entry }),
    },
  },
};
