// The size classes of a drawn entry (art gates, Buster 2026-12-02), shared by the board (pieces.js), the catalog (src/lib/catalog.js) and the writer (src/lib/catalog-art.js). Pure.
/** (Buster 2026-12-02: "flowers should be the same size as each other unless one is supposed to be bigger or smaller; animals should be sized
 *  in a way that makes them make sense next to each other"). A drawn entry may carry one (the entry's `art.scale`, sent as `scale` by /api/board); the board then sizes the
 *  drawing by it, so two things of one class draw the same height whatever each picture's own proportions are. tiny: fits in a hand (a flower, a pinecone, a mouse). small:
 *  knee high (a cat, a chest). medium: about a person's height (a dog, a door, a signpost). big: bigger than a person (a horse, a cart, a shed). large: house-sized (a house, a barn). huge: bigger than a house (a great tree, a hall,
 *  a dragon). An entry with none (the House, the Blob, every entry drawn before this) is sized as it always was. */
export const SIZE_CLASSES = Object.freeze(["tiny", "small", "medium", "big", "large", "huge"]);
export const sizeClassOf = (v) => (SIZE_CLASSES.includes(v) ? v : null);
/** A structure's class sets its FOOTPRINT, in tiles on a side (Buster 2026-12-02: "change the house (and large things) to take up 4x4 tiles instead of 2x2 so that they
 *  have the space they need", "create a size class for objects at 2x2 tile size too"): tiny, small and medium are 1x1, big 2x2, large 4x4, huge 6x6. This is the DEFAULT a new
 *  structure is given: the footprint itself is the game's (an entry's `attrs.size`, written by its rules or its ticket, which no class changes), and the writer picks the class that
 *  matches it (fitClass). */
export const CLASS_FOOTPRINT = Object.freeze({ tiny: 1, small: 1, medium: 1, big: 2, large: 4, huge: 6 });
/** The footprint {w, h} a class gives a structure, or null for a word that is not a class. */
export const classFootprint = (cls) => (sizeClassOf(cls) ? { w: CLASS_FOOTPRINT[cls], h: CLASS_FOOTPRINT[cls] } : null);
/** The classes that match a footprint: by its SHORTER side (a long low wall or bench is still a small thing): 1 -> tiny, small or medium; 2 or 3 -> big; 4 or 5 -> large; 6 or more -> huge.
 *  A size that is not {w, h} whole numbers matches every class. */
export function classesForSize(size) {
  const w = size && Number(size.w), h = size && Number(size.h);
  if (!Number.isInteger(w) || !Number.isInteger(h) || w < 1 || h < 1) return [...SIZE_CLASSES];
  const side = Math.min(w, h);
  return side >= 6 ? ["huge"] : side >= 4 ? ["large"] : side >= 2 ? ["big"] : ["tiny", "small", "medium"];
}
/** `cls` made to match `size` (a structure's footprint): kept when it matches, else the nearest class that does (a 1x1 that was called large is medium; a 4x4 called small is large). null stays null. */
export function fitClass(cls, size) {
  const c = sizeClassOf(cls);
  if (!c) return null;
  const ok = classesForSize(size);
  if (ok.includes(c)) return c;
  const i = SIZE_CLASSES.indexOf(c);
  return ok.reduce((best, k) => (Math.abs(SIZE_CLASSES.indexOf(k) - i) < Math.abs(SIZE_CLASSES.indexOf(best) - i) ? k : best), ok[0]);
}
/** A creature of each class is this many times a player's piece (HEIGHT) tall, from the top of the figure to its front foot. */
export const CREATURE_CLASS_TALL = Object.freeze({ tiny: 0.3, small: 0.55, medium: 0.95, big: 1.2, large: 1.5, huge: 2.4 });
/** A structure of each class is this many TILE WIDTHS tall (a tile's width on screen is 2 * HW, the footprint width of a 1x1), whatever its own footprint is: so a 2x2 and a 4x4 stand
 *  right beside a player's piece and a 1x1 (the numbers used to be fractions of the entry's own footprint, which made a class mean a different height at each footprint). tiny, small, medium
 *  are the same numbers as before for a 1x1 (a flower a third of a tile, the chest 0.7). big is 2.2: a 2x2 as tall as the House drew at 2x2 (1.1 footprints). large is 4.4: a 4x4 that fills its
 *  footprint as the 2x2 House did (about 1.1 footprints tall, a little over 1.0 wide). huge is 6.6, the same proportion on 6x6. */
export const STRUCTURE_CLASS_TALL = Object.freeze({ tiny: 0.33, small: 0.7, medium: 1.1, big: 2.2, large: 4.4, huge: 6.6 });
/** The widest a classed drawing may be, as a multiple of its class's height: a long low thing (a wall, a snake) gives up height before it is wider than this. */
export const CLASS_MAX_ASPECT = 1.6;
