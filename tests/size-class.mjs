// The size classes (art gates, Buster 2026-12-02): a drawn entry's class (tiny | small | medium | big | large | huge) sets how tall the board draws it (public/js/pieces.js
// structureArt, creatureArtSVG), in an ABSOLUTE height: tile widths for a structure (so a 2x2 and a 4x4 draw right beside a 1x1 and a player's piece), player-piece heights for a creature. Pinned: the same class draws the same height
// whatever the picture's own proportions, the classes are ordered, an entry with no class draws as it always did (the House 1.04 wide, the Chest 0.99), and a bad class is none.
// The stances of the structures are the live Rickshaw ones (as tests/structure-fit.mjs); the creatures' are SHAPED like a cat, a dog and a wolf (no live cut was read). Run: node tests/size-class.mjs
import { HEIGHT } from "../public/js/pieces-data.js";
import { SIZE_CLASS_IDS, readCatalog, readEntryDraft } from "../src/lib/catalog.js";
import { structureArt, creatureArtSVG, creatureScale, creatureZ, creatureArtTop, HW, HH, SIZE_CLASSES, sizeClassOf, classFootprint, classesForSize, fitClass, CREATURE_CLASS_TALL, STRUCTURE_CLASS_TALL, CLASS_MAX_ASPECT } from "../public/js/pieces.js";
import { CLASS_FOOTPRINT } from "../public/js/size-class.js";

let pass = 0, fail = 0;
const check = (name, ok, detail = "") => { if (ok) { pass++; console.log(`  ok    ${name}`); } else { fail++; console.log(`  FAIL  ${name}${detail ? "  -> " + detail : ""}`); } };
const J = JSON.stringify;
const A = `/rickshaw-1/art/${"b".repeat(64)}`;
const st = (w, h, cx, cy, rx, top, front) => ({ w, h, cx, cy, rx, top, front });
const HOUSE = st(468, 512, 236, 363.49, 207, 10, 502), CHEST = st(492, 512, 244.5, 348.43, 229.5, 10, 502), FLOWER = st(285, 512, 149.5, 488.95, 19.5, 10, 502);
const FLOWER2 = st(300, 512, 160, 470, 25, 14, 498), TREE = st(380, 512, 190, 480, 60, 8, 505);   // a second flower, drawn a little differently; a tree
const CAT = st(420, 400, 210, 350, 120, 40, 380), DOG = st(500, 420, 250, 360, 190, 30, 390), WOLF = st(512, 380, 256, 330, 200, 20, 350), TALLTHIN = st(120, 512, 60, 500, 20, 6, 506);
const on = (stance, w, h, scale) => structureArt({ art: A, w, h, scale, cut: { art: `${A}/cut`, stance } });
const tall = (r, s) => r.h * (s.front - s.top) / s.h;                 // the drawn height, top to front edge, in board units
const foot = (w, h) => (w + h) * HW;                                  // the footprint's width on screen
const TILE = 2 * HW;                                                  // a tile's width: the height unit of a structure class
const cr = (stance, scale) => creatureArtSVG({ art: A, scale, cut: { art: `${A}/cut`, stance } }, { part: "art" });
const creatureTall = (stance, scale) => (stance.front - stance.top) * creatureScale({ scale }, stance);

console.log("structures: the class sets the height, in tile widths (not the entry's own footprint)");
{
  const flowers = [FLOWER, FLOWER2].map((s) => tall(on(s, 1, 1, "tiny"), s));
  check("two 1x1 flowers of class tiny draw the same height, though their pictures differ", Math.abs(flowers[0] - flowers[1]) < 1e-9, J(flowers));
  check("tiny is a third of a tile's width tall", Math.abs(flowers[0] - TILE * STRUCTURE_CLASS_TALL.tiny) < 1e-9, J(flowers));
  const own = (c) => CLASS_FOOTPRINT[c], same = SIZE_CLASSES.map((c) => [FLOWER, FLOWER2, TREE].map((s) => tall(on(s, own(c), own(c), c), s)));
  check("every class draws one height, on the footprint it gives, for every picture that is not wider than the footprint allows (STRUCTURE_FILL of it)", same.every((row, i) => row.every((v) => Math.abs(v - row[0]) < 1e-9 && Math.abs(v - TILE * STRUCTURE_CLASS_TALL[SIZE_CLASSES[i]]) < 1e-9)), J(same));
  const order = SIZE_CLASSES.map((c) => tall(on(TREE, own(c), own(c), c), TREE));
  check("tiny < small < medium < big < large < huge, for one picture (on each class's own footprint)", order.every((v, i) => i === 0 || v > order[i - 1]), J(order));
  check("a flower (tiny) is smaller than a chest (small), which is smaller than a house (big, 2x2), whatever their pictures", tall(on(FLOWER, 1, 1, "tiny"), FLOWER) < tall(on(CHEST, 1, 1, "small"), CHEST) && tall(on(CHEST, 1, 1, "small"), CHEST) < tall(on(HOUSE, 2, 2, "big"), HOUSE));
  const f = on(FLOWER, 1, 1, "tiny"), u = f.w / FLOWER.w;
  check("classed, the floor ellipse's centre still sits on the footprint's centre", Math.abs(f.x + FLOWER.cx * u) < 1e-9 && Math.abs(f.y + FLOWER.cy * u + HH) < 1e-9, J(f));
  const wall = st(900, 200, 450, 180, 400, 10, 190), w = on(wall, 3, 1, "medium");
  check("a long low picture gives up height before it is wider than CLASS_MAX_ASPECT times its class's height", Math.abs(w.w - CLASS_MAX_ASPECT * TILE * STRUCTURE_CLASS_TALL.medium) < 1e-9 && tall(w, wall) < TILE * STRUCTURE_CLASS_TALL.medium, J(w));
}
console.log("a structure with no class (or a bad one) is sized as it always was");
{
  const house = on(HOUSE, 2, 2), chest = on(CHEST, 1, 1), flower = on(FLOWER, 1, 1);
  check("the House (2x2) is now 0.92 footprints wide (it was 1.04), the Chest 0.92 (it was 0.99), the Flower capped: exactly the numbers tests/structure-fit.mjs pins", Math.abs(house.w / (4 * HW) - 0.92) < 1e-9 && Math.abs(chest.w / (2 * HW) - 0.92) < 1e-9 && flower.w <= 1.2 * 2 * HW + 1e-9, J({ house, chest, flower }));
  check("a class that is not one (a typo, a number, an array, the prototype) is no class", ["Tiny", "gigantic", 3, ["tiny"], "", null, undefined, "__proto__", "constructor"].every((v) => sizeClassOf(v) === null && J(on(HOUSE, 2, 2, v)) === J(house)) && SIZE_CLASSES.every((c) => sizeClassOf(c) === c));
  check("the House as 'big' (2x2) draws exactly as the unclassed one (the fit to its footprint binds both: 0.92 wide, 0.97 footprints tall)", J(on(HOUSE, 2, 2, "big")) === J(house) && Math.abs(tall(house, HOUSE) / foot(2, 2) - 0.9672) < 1e-3, `${tall(house, HOUSE) / foot(2, 2)}`);
}
console.log("one class is one height at every footprint (Buster 2026-12-02: the House at 4x4)");
{
  const h = (w, hh, c) => tall(on(HOUSE, w, hh, c), HOUSE);
  const h2 = (s, w, hh, c) => tall(on(s, w, hh, c), s);
  check("a 'large' House at 4x4 would be 4.4 tiles tall (1.10 footprints) by its class, but its picture would then be 1.05 footprints wide: it is scaled down until it is no wider than the footprint allows, 0.92", Math.abs(h(4, 4, "large") / foot(4, 4) - 0.9672) < 1e-3 && h(4, 4, "large") < 4.4 * TILE);
  const lg = on(HOUSE, 4, 4, "large");
  check("the live House (4x4, large) is 0.92 footprints wide (206.08 u; it was 234.4, 1.05), taller than wide, its floor ellipse centred on the footprint", Math.abs(lg.w - 0.92 * foot(4, 4)) < 1e-9 && lg.h * (HOUSE.front - HOUSE.top) / HOUSE.h > lg.w * 0.9 && Math.abs(lg.x + HOUSE.cx * (lg.w / HOUSE.w)) < 1e-9 && Math.abs(lg.y + HOUSE.cy * (lg.w / HOUSE.w) + 4 * HH) < 1e-9, J(lg));
  check("the same class is the same height at every footprint it fits: a 'big' flower is 2.2 tiles at 2x2 and at 4x4; on a 1x1 it is held inside the footprint instead (no wider than 0.92 of it)", [2, 4].every((n) => Math.abs(tall(on(FLOWER, n, n, "big"), FLOWER) - 2.2 * TILE) < 1e-9) && on(FLOWER, 1, 1, "big").w <= 0.92 * foot(1, 1) + 1e-9 && on(TREE, 1, 1, "big").w <= 0.92 * foot(1, 1) + 1e-9);
  check("a 2x2 'big' is twice a 1x1 'medium' and half a 4x4 'large' (1.10 / 2.20 / 4.40 tiles), for a thin picture the fit does not touch", Math.abs(h2(FLOWER, 2, 2, "big") - 2 * h2(FLOWER, 1, 1, "medium")) < 1e-9 && Math.abs(h2(FLOWER, 4, 4, "large") - 2 * h2(FLOWER, 2, 2, "big")) < 1e-9);
  check("the classed 1x1 entries that are live do not move: a tiny Flower is 0.33 tiles and a small Chest 0.70 (the numbers #206 gave them as fractions of a 1x1 footprint)", Math.abs(tall(on(FLOWER, 1, 1, "tiny"), FLOWER) - 0.33 * TILE) < 1e-9 && Math.abs(tall(on(CHEST, 1, 1, "small"), CHEST) - 0.7 * TILE) < 1e-9);
  const order = SIZE_CLASSES.map((c) => STRUCTURE_CLASS_TALL[c]);
  check("a player's piece (0.66 tile) stands under a medium (1.10), a big (2.20) and a large (4.40)", HEIGHT / TILE < order[2] && order.every((v, i) => i === 0 || v > order[i - 1]), J(order));
}
console.log("a structure's picture is never wider than STRUCTURE_FILL of its footprint (Buster 2026-12-02: the House 'goes a little over 4x4')");
{
  const pics = { HOUSE, CHEST, FLOWER, FLOWER2, TREE, wall: st(900, 200, 450, 180, 400, 10, 190), TALLTHIN };
  const sizes = [[1, 1], [2, 2], [4, 4], [6, 6], [3, 1], [1, 4]], cls = [undefined, ...SIZE_CLASSES];
  const bad = [];
  for (const [n, s] of Object.entries(pics)) for (const [w, hh] of sizes) for (const c of cls) { const r = on(s, w, hh, c); if (r.w > 0.92 * foot(w, hh) + 1e-9) bad.push(`${n} ${w}x${hh} ${c}: ${(r.w / foot(w, hh)).toFixed(3)}`); }
  check("whatever the picture, the footprint and the class (or none), the drawn width is at most 0.92 of the footprint's", bad.length === 0, bad.slice(0, 5).join("; "));
  const centred = [], cx = (w, hh) => (w - hh) / 2 * HW, cy = (w, hh) => -(w + hh) / 2 * HH;
  for (const [n, s] of Object.entries(pics)) for (const [w, hh] of sizes) for (const c of cls) { const r = on(s, w, hh, c), u = r.w / s.w; if (Math.abs(r.x + s.cx * u - cx(w, hh)) > 1e-9 || Math.abs(r.y + s.cy * u - cy(w, hh)) > 1e-9) centred.push(`${n} ${w}x${hh} ${c}`); }
  check("scaled down or not, the floor ellipse's centre stays on the footprint's centre", centred.length === 0, centred.slice(0, 5).join("; "));
  const lg = on(HOUSE, 4, 4, "large");
  check("the live Rickshaw House (4x4, large) came out 234.4 u wide, 1.05 of its 224 u footprint; now 206.08, 0.92, and 216.6 u tall (it was 246.4)", Math.abs(lg.w - 206.08) < 1e-9 && Math.abs(tall(lg, HOUSE) - 216.6) < 0.05, J({ w: lg.w, tall: tall(lg, HOUSE) }));
  check("the classed 1x1 entries do not change: the tiny Flower is 18.5 u tall and the small Chest 39.2 u (their widths are far under the fit)", on(FLOWER, 1, 1, "tiny").w < 0.92 * foot(1, 1) && Math.abs(tall(on(FLOWER, 1, 1, "tiny"), FLOWER) - 18.48) < 1e-9 && Math.abs(tall(on(CHEST, 1, 1, "small"), CHEST) - 39.2) < 1e-9 && Math.abs(on(CHEST, 1, 1, "small").w - 39.2) < 1e-3 && Math.abs(on(FLOWER, 1, 1, "tiny").w - 10.7) < 0.05, J([on(FLOWER, 1, 1, "tiny"), on(CHEST, 1, 1, "small")]));
  check("a cube-like picture (as wide as it is tall) of a large 4x4 draws 0.92 wide and 0.92 footprints tall, a narrow one keeps its class height", Math.abs(on(st(400, 400, 200, 320, 180, 10, 390), 4, 4, "large").w - 0.92 * foot(4, 4)) < 1e-9 && Math.abs(tall(on(TREE, 4, 4, "large"), TREE) - 4.4 * TILE) < 1e-9);
  const wideOrder = ["tiny", "small", "medium"].map((c) => tall(on(CHEST, 1, 1, c), CHEST));
  check("a wide picture (the Chest, nearly square) of class medium on a 1x1 is held to 0.92 of the tile wide, so it draws shorter than its class height (1.10 tiles) yet still taller than small", wideOrder[2] < 1.1 * TILE - 1e-6 && wideOrder[2] > wideOrder[1] && Math.abs(on(CHEST, 1, 1, "medium").w - 0.92 * foot(1, 1)) < 1e-9, J(wideOrder));
  const pre = structureArt({ art: A, w: 4, h: 4, scale: "large" });
  check("before the cut the whole picture's box is 0.92 of the footprint wide too", Math.abs(pre.w - 0.92 * foot(4, 4)) < 1e-9 && Math.abs(pre.x + pre.w / 2) < 1e-9, J(pre));
}
console.log("a class and its footprint");
{
  check("tiny, small and medium cover 1x1, big 2x2, large 4x4, huge 6x6", J(SIZE_CLASSES.map((c) => classFootprint(c))) === J([1, 1, 1, 2, 4, 6].map((n) => ({ w: n, h: n }))) && classFootprint("gigantic") === null && classFootprint("__proto__") === null);
  check("the classes that match a footprint go by its shorter side: 1xN is a small thing, 2-3 big, 4-5 large, 6+ huge; a size that is not a size matches every class", J(classesForSize({ w: 1, h: 1 })) === J(["tiny", "small", "medium"]) && J(classesForSize({ w: 3, h: 1 })) === J(["tiny", "small", "medium"]) && J(classesForSize({ w: 2, h: 2 })) === J(["big"]) && J(classesForSize({ w: 3, h: 4 })) === J(["big"]) && J(classesForSize({ w: 4, h: 4 })) === J(["large"]) && J(classesForSize({ w: 6, h: 7 })) === J(["huge"]) && J(classesForSize(null)) === J(SIZE_CLASSES) && J(classesForSize({ w: 0, h: 2 })) === J(SIZE_CLASSES));
  check("fitClass keeps a class that matches the footprint, moves one that does not to the nearest that does, and leaves none as none", fitClass("small", { w: 1, h: 1 }) === "small" && fitClass("large", { w: 1, h: 1 }) === "medium" && fitClass("huge", { w: 1, h: 1 }) === "medium" && fitClass("small", { w: 4, h: 4 }) === "large" && fitClass("huge", { w: 4, h: 4 }) === "large" && fitClass("medium", { w: 2, h: 2 }) === "big" && fitClass("large", { w: 2, h: 2 }) === "big" && fitClass("large", null) === "large" && fitClass(null, { w: 4, h: 4 }) === null && fitClass("gigantic", { w: 4, h: 4 }) === null);
}
console.log("creatures: the class sets the height, in a player's piece's heights");
{
  const h = (s, c) => creatureTall(s, c) / HEIGHT;
  check("a cat and a wolf of class medium are the same height", Math.abs(h(CAT, "medium") - h(WOLF, "medium")) < 1e-9 && Math.abs(h(DOG, "medium") - CREATURE_CLASS_TALL.medium) < 1e-9);
  check("a cat (small) is shorter than a dog (medium), which is shorter than a wolf (large); a mouse (tiny) is the smallest", h(CAT, "small") < h(DOG, "medium") && h(DOG, "medium") < h(WOLF, "large") && h(CAT, "tiny") < h(CAT, "small"));
  const order = SIZE_CLASSES.map((c) => h(CAT, c));
  check("tiny < small < medium < big < large < huge, for one picture; medium is about a player's piece (0.95)", order.every((v, i) => i === 0 || v > order[i - 1]) && Math.abs(order[2] - 0.95) < 1e-9, J(order));
  const s = cr(DOG, "small"), m = /width="([\d.]+)" height="([\d.]+)"/.exec(s);
  check("the board's drawing carries it: the image's height is the class height times the picture's full height over its figure's", !!m && Math.abs(Number(m[2]) - creatureTall(DOG, "small") * DOG.h / (DOG.front - DOG.top)) < 0.01, s);
  const long = st(900, 300, 450, 270, 300, 10, 290);
  check("a long low creature (a snake) is held to CLASS_MAX_ASPECT times its class's height wide", creatureScale({ scale: "medium" }, long) * long.w <= CLASS_MAX_ASPECT * HEIGHT * CREATURE_CLASS_TALL.medium + 1e-9);
  const z = creatureZ({ art: A, scale: "tiny", cut: { art: `${A}/cut`, stance: CAT } });
  check("its z sits at its figure's top right, so it follows the class too", z.y > creatureZ({ art: A, scale: "large", cut: { art: `${A}/cut`, stance: CAT } }).y, J(z));
  const tops = SIZE_CLASSES.map((c) => creatureArtTop({ art: A, scale: c, cut: { art: `${A}/cut`, stance: DOG } }));
  check("the fitted view can take in a creature's picture: its top is above its tile's centre, higher for a bigger class, and none before it is cut", tops.every((v, i) => v < 0 && (i === 0 || v < tops[i - 1])) && creatureArtTop({ art: A }) === null && creatureArtTop(null) === null, J(tops));
  check("a cut creature with no class has the top it always had (the old scale): its picture's top is cy times the floor-ellipse scale above its tile's centre", Math.abs(creatureArtTop({ art: A, cut: { art: `${A}/cut`, stance: DOG } }) + DOG.cy * Math.min(14 / DOG.rx, HEIGHT * 1.2 / (DOG.front - DOG.top))) < 1e-9);
  const none = creatureScale({}, DOG);
  check("a creature with no class (the Blob, every creature drawn before) is sized as it always was: floor ellipse 14 wide at most, no taller than 1.2 pieces", Math.abs(none - Math.min(14 / DOG.rx, HEIGHT * 1.2 / (DOG.front - DOG.top))) < 1e-12 && creatureScale({ scale: "gigantic" }, DOG) === none);
}
console.log("the catalog keeps a class and drops one that is not");
{
  check("catalog.js's list of classes is the board's list (it cannot import it: the game sandbox reads only the engine)", J(SIZE_CLASS_IDS) === J(SIZE_CLASSES));
  const e = (art) => ({ id: "I2", name: "Flower", kind: "item", attrs: {}, flavor: {}, art });
  const keep = readCatalog([e({ saved: [{ key: "a.png" }], default: "a.png", scale: "tiny" })], {}), drop = readCatalog([e({ saved: [{ key: "a.png" }], default: "a.png", scale: "gigantic" })], {}), none = readCatalog([e({ saved: [], default: null })], {});
  check("catalog.json's art.scale is kept when it is a class", keep.entries[0]?.art?.scale === "tiny", J(keep));
  check("a class that is not one is dropped (the entry is still read, and is sized as it always was); an entry with no class has no scale key (nothing else about a stored entry changes)", drop.entries[0]?.art && !("scale" in drop.entries[0].art) && !("scale" in none.entries[0].art) && J(none.entries[0].art) === J({ saved: [], default: null }), J([drop, none]));
  const d = (art) => readEntryDraft({ kind: "entry", name: "Daisy", catalogKind: "item", art }, {});
  check("a ticket's entry may carry a class in its art (a draft's size class, as for a catalog entry); a word that is not one is refused with a reason", d({ prompt: "a daisy", scale: " Tiny " }).entry?.art?.scale === "tiny" && /tiny, small, medium, big, large or huge/.test(d({ prompt: "a daisy", scale: "gigantic" }).error ?? "") && !("scale" in (d({ prompt: "a daisy" }).entry?.art ?? {})));
}
console.log(`${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
