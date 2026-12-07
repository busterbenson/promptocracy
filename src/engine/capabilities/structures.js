// Capability: structures on the board (rules 701.5, 704.1). A structure is a catalog entry of kind structure with a size; once placed it covers its w by h footprint of tiles.
// Storage: table `structures` (migration 0028; `variant` column, migration 0042). Adds: ctx.structures, structureAt(), the `place` effect (optionally with a variant), ctx.catalog[i].drawings.
import { validCoord } from "../../lib/geometry.js";

/** A structure entry keeps at most this many saved drawings (LIMITS.saved), so a variant is 0 to this minus 1. @rule 701.1 */
export const MAX_VARIANTS = 20;

/** Does the structure `o` (anchor x, y, size w by h, level z) cover the tile? @rule 701.5 */
export const covers = (o, x, y, z) => o.z === z && x >= o.x && x < o.x + o.w && y >= o.y && y < o.y + o.h;

/**
 * The structure whose footprint holds the tile (x, y, z): a structure's footprint is w tiles along x and h along y from its anchor (x, y). Undefined when no structure covers it. @rule 701.5
 */
export function structureAt(ctx, x, y, z = 0) {
  return (ctx.structures || []).find((s) => covers(s, x, y, z));
}

/**
 * A structure goes onto the board: its entry must be a structure with a size (704.1), and every tile of its footprint must be charted, have no piece or creature on it
 * and be under no other structure. Anything else THROWS, as `appear` does. Returns the op the host writes. `occupied(x, y, z)` says whether a piece or creature stands there;
 * `S` is the structures already on the board. With `e.under` (the rule's own choice, for this one placement) a piece or creature MAY stand on the tile: allowed only for a 1x1 structure, and never over
 * another structure; the board draws the piece in front of it. @rule 701.5
 */
export function placeOp(e, catalog, tiles, occupied, S) {
  const entry = catalog.find((x) => x.id === e.entry);
  if (!entry) throw new Error(`place: no catalog entry ${e.entry}`);
  if (entry.kind !== "structure") throw new Error(`place: ${e.entry} is a ${entry.kind}, not a structure`);
  const size = entry.attrs?.size;
  if (!size || !Number.isInteger(size.w) || !Number.isInteger(size.h) || size.w < 1 || size.h < 1) throw new Error(`place: ${e.entry} has no size`);
  const { x, y, z } = e.tile;
  if (e.under && (size.w !== 1 || size.h !== 1)) throw new Error(`place: ${e.entry} is ${size.w} by ${size.h}; only a 1 by 1 structure may be placed under a piece`);
  for (let dx = 0; dx < size.w; dx++) for (let dy = 0; dy < size.h; dy++) {
    const tx = x + dx, ty = y + dy;
    if (!tiles.has(tx, ty, z)) throw new Error(`place: ${tx},${ty},${z} is not charted`);
    if (!e.under && occupied(tx, ty, z)) throw new Error(`place: ${tx},${ty},${z} is occupied`);
    if (S.some((o) => covers(o, tx, ty, z))) throw new Error(`place: ${tx},${ty},${z} is under another structure`);
  }
  return { op: "place", entry: entry.id, x, y, z, w: size.w, h: size.h, ...(e.variant !== undefined ? { variant: e.variant } : {}) };
}

/**
 * A structure leaves the board: its target is {structure: id}, an id of ctx.structures (a typed ref, so a later capability can take {thing: id} through the same effect). `S` is the structures
 * on the board; the structure is taken out of it, so later night rules no longer see it (602.6). Anything else THROWS, as `place` does. Returns the op the host writes. A structure
 * placed earlier tonight has no row yet (its id is negative): `fresh` says so, and the board then drops its place op instead of writing a removal. @rule 701.5
 */
export function removeOp(e, S) {
  const id = e.target?.structure;
  const i = S.findIndex((o) => o.id === id);
  if (i < 0) throw new Error(`remove: no structure ${id} on the board`);
  const [o] = S.splice(i, 1);
  return { op: "remove", structure: id, entry: o.entry, x: o.x, y: o.y, z: o.z, w: o.w, h: o.h, fresh: id < 0 };
}

export default {
  name: "structures",
  sentence: "Structures are on the board: ctx.structures lists each one (id, entry, x, y, z and its size w by h tiles from its lowest corner), structureAt(ctx, x, y, z) finds the structure on a tile, the place effect puts a structure entry onto the board (every tile of its footprint charted and clear of pieces, creatures and other structures; place(entry, tile, {under: true}) lets a 1 by 1 structure go onto a tile a piece or creature stands on, drawn behind it, never onto another structure; place(entry, tile, {variant: n}) has the board draw that placement in the entry's nth saved drawing, n from 0 to 19 and wrapped to the drawings the entry has, ctx.catalog[i].drawings counts them and ctx.structures[i].variant reads it back, null for the default drawing), the remove effect (after an action or at night, its target {structure: id} from ctx.structures) takes a structure off the board for good, and later night rules no longer see it, and a player is in a structure when standing on any tile of it (701.5, 704.1).",
  storage: { migration: "0028_structures.sql", table: "structures" },
  hooks: {},
  effects: {
    remove: {
      night: true,
      afterAction: true,
      /** @rule 701.5 */
      validate: (e) => (e.target && typeof e.target === "object" && !Array.isArray(e.target) && Number.isSafeInteger(e.target.structure) && Object.keys(e.target).length === 1 ? null : "remove needs a target: {structure: id}, an id from ctx.structures"),
      /** @rule 701.5 */
      make: (target) => ({ type: "remove", target }),
    },
    place: {
      night: true,
      /** @rule 701.5 */
      validate: (e) => (typeof e.entry === "string" && e.entry && e.entry.length <= 40 && e.tile && validCoord(e.tile.x, e.tile.y, e.tile.z ?? 0)
        ? (e.under !== undefined && e.under !== true ? "place's under must be true when given"
          : e.variant !== undefined && !(Number.isInteger(e.variant) && e.variant >= 0 && e.variant < MAX_VARIANTS) ? `place's variant must be a whole number from 0 to ${MAX_VARIANTS - 1} (use Math.floor(ctx.rng() * entry.drawings))` : null)
        : "place needs a structure entry and a tile (its lowest x and y)"),
      /** @rule 701.5 */
      make: (entry, tile, opts = {}) => ({ type: "place", entry, tile: { x: tile.x, y: tile.y, z: tile.z ?? 0 }, ...(opts.under ? { under: true } : {}), ...(opts.variant !== undefined ? { variant: opts.variant } : {}) }),
    },
  },
  /** @rule 701.5 */
  ctxData: (o) => ({ structures: (o.structures ?? []).map((s) => ({ id: s.id, entry: s.entry, x: s.x, y: s.y, z: s.z ?? 0, w: s.w, h: s.h, variant: Number.isInteger(s.variant) ? s.variant : null })) }),
  /** How many saved drawings the entry has, so a rule can choose one: Math.floor(ctx.rng() * entry.drawings). @rule 701.1 */
  catalogEntry: (e) => ({ drawings: Number.isInteger(e.drawings) ? e.drawings : Array.isArray(e.art?.saved) ? e.art.saved.length : 0 }),   // a raw catalog.json entry (a rule test's makeCtx, the proposal check) carries art.saved, the Worker's adds drawings
};
