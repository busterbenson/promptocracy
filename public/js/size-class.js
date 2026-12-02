// The size classes of a drawn entry (art gates, Buster 2026-12-02), shared by the board (pieces.js), the catalog (src/lib/catalog.js) and the writer (src/lib/catalog-art.js). Pure.
/** (Buster 2026-12-02: "flowers should be the same size as each other unless one is supposed to be bigger or smaller; animals should be sized
 *  in a way that makes them make sense next to each other"). A drawn entry may carry one (the entry's `art.scale`, sent as `scale` by /api/board); the board then sizes the
 *  drawing by it, so two things of one class draw the same height whatever each picture's own proportions are. tiny: fits in a hand (a flower, a pinecone, a mouse). small:
 *  knee high (a cat, a chest). medium: about a person's height (a dog, a door, a House's storey). large: bigger than a person (a horse, a cart, a small house). huge: a hall,
 *  a tree, a dragon. An entry with none (the House, the Blob, every entry drawn before this) is sized as it always was. */
export const SIZE_CLASSES = Object.freeze(["tiny", "small", "medium", "large", "huge"]);
export const sizeClassOf = (v) => (SIZE_CLASSES.includes(v) ? v : null);
/** A creature of each class is this many times a player's piece (HEIGHT) tall, from the top of the figure to its front foot. */
export const CREATURE_CLASS_TALL = Object.freeze({ tiny: 0.3, small: 0.55, medium: 0.95, large: 1.5, huge: 2.4 });
/** A structure of each class is this many footprint widths tall (the footprint's width on screen: (w + h) * HW, so a 1x1 is 2 * HW, a 2x2 is 4 * HW): a 1x1 flower
 *  (tiny) is a third of the footprint's width, the House (2x2, today 1.09) is medium. */
export const STRUCTURE_CLASS_TALL = Object.freeze({ tiny: 0.33, small: 0.7, medium: 1.1, large: 1.7, huge: 2.6 });
/** The widest a classed drawing may be, as a multiple of its class's height: a long low thing (a wall, a snake) gives up height before it is wider than this. */
export const CLASS_MAX_ASPECT = 1.6;
