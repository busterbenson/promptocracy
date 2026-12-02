// How big a structure's cut drawing stands on its footprint (public/js/pieces.js structureArt, rule 701.5): sized by its floor ellipse, but never more
// than STRUCTURE_MAX_WIDE footprints across or STRUCTURE_MAX_TALL tall. The stances are the live Rickshaw ones (2026-12-02). Run: node tests/structure-fit.mjs
import { structureArt, HW, HH, STRUCTURE_MAX_WIDE, STRUCTURE_MAX_TALL } from "../public/js/pieces.js";

let pass = 0, fail = 0;
const check = (name, ok, detail = "") => { if (ok) { pass++; console.log(`  ok    ${name}`); } else { fail++; console.log(`  FAIL  ${name}${detail ? "  -> " + detail : ""}`); } };
const A = `/rickshaw-1/art/${"b".repeat(64)}`;
const at = (stance, w, h) => structureArt({ art: A, w, h, cut: { art: `${A}/cut`, stance } });
const HOUSE = { w: 468, h: 512, cx: 236, cy: 363.49, rx: 207, top: 10, front: 502 };
const CHEST = { w: 492, h: 512, cx: 244.5, cy: 348.43, rx: 229.5, top: 10, front: 502 };
const FLOWER = { w: 285, h: 512, cx: 149.5, cy: 488.95, rx: 19.5, top: 10, front: 502 };
const tall = (r, st) => r.h * (st.front - st.top) / st.h;

const house = at(HOUSE, 2, 2), chest = at(CHEST, 1, 1), flower = at(FLOWER, 1, 1);
check("the House (2x2) is held inside its footprint: 0.92 footprints wide (its floor ellipse alone made it 1.04, a little over)", Math.abs(house.w / (4 * HW) - 0.92) < 1e-9, J(house));
check("the Chest (1x1) too: 0.92 wide (it was 0.99)", Math.abs(chest.w / (2 * HW) - 0.92) < 1e-9, J(chest));
check("a thin-based drawing (the Flower: a stem 39 px wide on a 285 px picture) is held to the caps, not blown up about 7x", flower.w <= STRUCTURE_MAX_WIDE * 2 * HW + 1e-9 && tall(flower, FLOWER) <= STRUCTURE_MAX_TALL * 2 * HW + 1e-9 && flower.w > HW, J(flower));
const u = flower.w / FLOWER.w, centre = { x: 0, y: -HH };   // a 1x1 footprint's centre, relative to its front corner
check("capped, its floor ellipse's centre still sits on the footprint's centre", Math.abs(flower.x + FLOWER.cx * u - centre.x) < 1e-9 && Math.abs(flower.y + FLOWER.cy * u - centre.y) < 1e-9, J(flower));
const big = structureArt({ art: A, w: 4, h: 4, scale: "large", cut: { art: `${A}/cut`, stance: HOUSE } }), ub = big.w / HOUSE.w;
check("the live Rickshaw House (4x4, large) is 206.08 u wide, 0.92 of its 224 u footprint (it was 234.4, 1.05), and still centred on the footprint", Math.abs(big.w - 0.92 * 8 * HW) < 1e-9 && Math.abs(big.x + HOUSE.cx * ub) < 1e-9 && Math.abs(big.y + HOUSE.cy * ub + 4 * HH) < 1e-9, J(big));
console.log(`${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
function J(x) { return JSON.stringify(x); }
