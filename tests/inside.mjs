// The "inside a building" rule (public/js/inside.js), no browser: what counts as a building, who is inside, who may see.
// Run: node tests/inside.mjs
import { isBuilding, insideOf, occupantsOf, visibleBuildingOf, canSeeInside } from "../public/js/inside.js";
let bad = 0;
const check = (name, ok) => { console.log((ok ? "  ok    " : "  FAIL  ") + name); if (!ok) bad++; };
const house = { id: 1, name: "House", w: 2, h: 2, at: { x: 1, y: 1, z: 0 } };
const hut = { id: 2, name: "Hut", w: 1, h: 1, building: true, at: { x: 5, y: 5, z: 0 } };
const flower = { id: 3, name: "Flower", w: 1, h: 1, at: { x: -3, y: -3, z: 0 } };
const at = (x, y, z = 0) => ({ at: { x, y, z } });
const board = { structures: [house, hut, flower], pieces: [{ name: "Ana", color: { key: "teal" }, ...at(2, 2) }, { name: "Bo", color: { key: "cobalt" }, ...at(-3, -3) }, { name: "Cy", color: { key: "plum" }, ...at(5, 5) }, { name: "Di", color: { key: "rose" }, ...at(3, 1) }], creatures: [{ id: 7, name: "Pancake", ...at(1, 2) }, { id: 8, name: "Blob", ...at(9, 9) }] };
check("a structure over more than one tile is a building", isBuilding(house));
check("a 1x1 structure is not, unless its entry says building: true", !isBuilding(flower) && isBuilding(hut));
check("a piece on any of the House's four tiles is inside it", [[1, 1], [2, 1], [1, 2], [2, 2]].every(([x, y]) => insideOf(at(x, y), [house]) === house));
check("a piece just outside (3,1), (0,1) or on another level is not", [[3, 1], [0, 1], [1, 3]].every(([x, y]) => !insideOf(at(x, y), [house])) && !insideOf(at(1, 1, 1), [house]));
check("a piece on a 1x1 thing on the ground is not inside it; on a 1x1 building it is", !insideOf(board.pieces[1], board.structures) && insideOf(board.pieces[2], board.structures) === hut);
check("a creature is inside like a piece", insideOf(board.creatures[0], board.structures) === house && !insideOf(board.creatures[1], board.structures));
check("the House's occupants today: everyone on its tiles, players first then creatures", occupantsOf(house, board, { me: "plum" }).map((o) => o.piece.name).join() === "Ana,Pancake");
check("the hut's occupant is Cy", occupantsOf(hut, board).map((o) => o.piece.name).join() === "Cy");
check("a piece's building as the viewer sees it", visibleBuildingOf(board.pieces[0], board, {}) === house && visibleBuildingOf(board.pieces[3], board, {}) === null);
check("canSeeInside is the one place that decides who may see (today: all)", canSeeInside({}, house, {}, board) === true);
check("no structures, no board: nothing is inside, nothing throws", insideOf(at(0, 0), undefined) === null && occupantsOf(house, {}).length === 0);
process.exit(bad ? 1 : 0);
