// The size classes (art gates, Buster 2026-12-02): a drawn entry's class (tiny | small | medium | large | huge) sets how tall the board draws it (public/js/pieces.js
// structureArt, creatureArtSVG), as a fraction of a reference: the footprint for a structure, a player's piece for a creature. Pinned: the same class draws the same height
// whatever the picture's own proportions, the classes are ordered, an entry with no class draws as it always did (the House 1.04 wide, the Chest 0.99), and a bad class is none.
// The stances of the structures are the live Rickshaw ones (as tests/structure-fit.mjs); the creatures' are SHAPED like a cat, a dog and a wolf (no live cut was read). Run: node tests/size-class.mjs
import { HEIGHT } from "../public/js/pieces-data.js";
import { SIZE_CLASS_IDS, readCatalog, readEntryDraft } from "../src/lib/catalog.js";
import { structureArt, creatureArtSVG, creatureScale, creatureZ, creatureArtTop, HW, HH, SIZE_CLASSES, sizeClassOf, CREATURE_CLASS_TALL, STRUCTURE_CLASS_TALL, CLASS_MAX_ASPECT } from "../public/js/pieces.js";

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
const cr = (stance, scale) => creatureArtSVG({ art: A, scale, cut: { art: `${A}/cut`, stance } }, { part: "art" });
const creatureTall = (stance, scale) => (stance.front - stance.top) * creatureScale({ scale }, stance);

console.log("structures: the class sets the height, in footprint widths");
{
  const flowers = [FLOWER, FLOWER2].map((s) => tall(on(s, 1, 1, "tiny"), s));
  check("two 1x1 flowers of class tiny draw the same height, though their pictures differ", Math.abs(flowers[0] - flowers[1]) < 1e-9, J(flowers));
  check("tiny is a third of a 1x1 footprint's width tall", Math.abs(flowers[0] - foot(1, 1) * STRUCTURE_CLASS_TALL.tiny) < 1e-9, J(flowers));
  const same = SIZE_CLASSES.map((c) => [HOUSE, CHEST, FLOWER, FLOWER2, TREE].map((s) => tall(on(s, 1, 1, c), s)));
  check("every class draws one height for every picture that is not wider than CLASS_MAX_ASPECT times it", same.every((row, i) => row.every((v) => Math.abs(v - row[0]) < 1e-9 && Math.abs(v - foot(1, 1) * STRUCTURE_CLASS_TALL[SIZE_CLASSES[i]]) < 1e-9)), J(same));
  const order = SIZE_CLASSES.map((c) => tall(on(CHEST, 1, 1, c), CHEST));
  check("tiny < small < medium < large < huge, for one picture", order.every((v, i) => i === 0 || v > order[i - 1]), J(order));
  check("a flower (tiny) is smaller than a house (medium, 2x2) and than a chest (small), whatever their pictures", tall(on(FLOWER, 1, 1, "tiny"), FLOWER) < tall(on(CHEST, 1, 1, "small"), CHEST) && tall(on(CHEST, 1, 1, "small"), CHEST) < tall(on(HOUSE, 2, 2, "medium"), HOUSE));
  const f = on(FLOWER, 1, 1, "tiny"), u = f.w / FLOWER.w;
  check("classed, the floor ellipse's centre still sits on the footprint's centre", Math.abs(f.x + FLOWER.cx * u) < 1e-9 && Math.abs(f.y + FLOWER.cy * u + HH) < 1e-9, J(f));
  const wall = st(900, 200, 450, 180, 400, 10, 190), w = on(wall, 3, 1, "medium");
  check("a long low picture gives up height before it is wider than CLASS_MAX_ASPECT times its class's height", Math.abs(w.w - CLASS_MAX_ASPECT * foot(3, 1) * STRUCTURE_CLASS_TALL.medium) < 1e-9 && tall(w, wall) < foot(3, 1) * STRUCTURE_CLASS_TALL.medium, J(w));
}
console.log("a structure with no class (or a bad one) is sized as it always was");
{
  const house = on(HOUSE, 2, 2), chest = on(CHEST, 1, 1), flower = on(FLOWER, 1, 1);
  check("the House (2x2) is 1.04 footprints wide, the Chest 0.99, the Flower capped: exactly the numbers tests/structure-fit.mjs pins", Math.abs(house.w / (4 * HW) - 116.48 / 112) < 1e-9 && Math.abs(chest.w - 55.224052287581706) < 1e-9 && flower.w <= 1.2 * 2 * HW + 1e-9, J({ house, chest, flower }));
  check("a class that is not one (a typo, a number, an array, the prototype) is no class", ["Tiny", "gigantic", 3, ["tiny"], "", null, undefined, "__proto__", "constructor"].every((v) => sizeClassOf(v) === null && J(on(HOUSE, 2, 2, v)) === J(house)) && SIZE_CLASSES.every((c) => sizeClassOf(c) === c));
  check("the House as 'medium' would draw about as it does now (1.10 tall against 1.093 today): under a one percent step, not a redraw", Math.abs(tall(on(HOUSE, 2, 2, "medium"), HOUSE) / foot(2, 2) - 1.10) < 1e-9 && Math.abs(tall(house, HOUSE) / foot(2, 2) - 1.0933) < 1e-3, `${tall(house, HOUSE) / foot(2, 2)}`);
}
console.log("creatures: the class sets the height, in a player's piece's heights");
{
  const h = (s, c) => creatureTall(s, c) / HEIGHT;
  check("a cat and a wolf of class medium are the same height", Math.abs(h(CAT, "medium") - h(WOLF, "medium")) < 1e-9 && Math.abs(h(DOG, "medium") - CREATURE_CLASS_TALL.medium) < 1e-9);
  check("a cat (small) is shorter than a dog (medium), which is shorter than a wolf (large); a mouse (tiny) is the smallest", h(CAT, "small") < h(DOG, "medium") && h(DOG, "medium") < h(WOLF, "large") && h(CAT, "tiny") < h(CAT, "small"));
  const order = SIZE_CLASSES.map((c) => h(CAT, c));
  check("tiny < small < medium < large < huge, for one picture; medium is about a player's piece (0.95)", order.every((v, i) => i === 0 || v > order[i - 1]) && Math.abs(order[2] - 0.95) < 1e-9, J(order));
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
  check("a creature with no class (the Blob, every creature drawn before) is sized as it always was: floor ellipse 14 wide at most, no taller than 1.2 pieces", Math.abs(none - Math.min(14 / DOG.rx, HEIGHT * 1.2 / (DOG.front - DOG.top))) < 1e-12 && creatureScale({ scale: "big" }, DOG) === none);
}
console.log("the catalog keeps a class and drops one that is not");
{
  check("catalog.js's list of classes is the board's list (it cannot import it: the game sandbox reads only the engine)", J(SIZE_CLASS_IDS) === J(SIZE_CLASSES));
  const e = (art) => ({ id: "I2", name: "Flower", kind: "item", attrs: {}, flavor: {}, art });
  const keep = readCatalog([e({ saved: [{ key: "a.png" }], default: "a.png", scale: "tiny" })], {}), drop = readCatalog([e({ saved: [{ key: "a.png" }], default: "a.png", scale: "gigantic" })], {}), none = readCatalog([e({ saved: [], default: null })], {});
  check("catalog.json's art.scale is kept when it is a class", keep.entries[0]?.art?.scale === "tiny", J(keep));
  check("a class that is not one is dropped (the entry is still read, and is sized as it always was); an entry with no class has no scale key (nothing else about a stored entry changes)", drop.entries[0]?.art && !("scale" in drop.entries[0].art) && !("scale" in none.entries[0].art) && J(none.entries[0].art) === J({ saved: [], default: null }), J([drop, none]));
  const d = (art) => readEntryDraft({ kind: "entry", name: "Daisy", catalogKind: "item", art }, {});
  check("a ticket's entry may carry a class in its art (a draft's size class, as for a catalog entry); a word that is not one is refused with a reason", d({ prompt: "a daisy", scale: " Tiny " }).entry?.art?.scale === "tiny" && /tiny, small, medium, large or huge/.test(d({ prompt: "a daisy", scale: "big" }).error ?? "") && !("scale" in (d({ prompt: "a daisy" }).entry?.art ?? {})));
}
console.log(`${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
