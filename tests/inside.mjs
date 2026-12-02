// The "inside a building" rule (public/js/inside.js), no browser: what counts as a building, who is inside, who may see.
// Run: node tests/inside.mjs
import { isBuilding, insideOf, occupantsOf, visibleBuildingOf, canSeeInside, stepOnto } from "../public/js/inside.js";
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
// stepOnto: where "Enter the House" / "Step onto the Flower" lands
const tiles = []; for (let x = -4; x <= 4; x++) for (let y = -4; y <= 4; y++) tiles.push({ x, y, z: 0 });
const R = { move_distance: 1, diagonal_moves: true, shared_tiles: false };
const none = () => false;
check("stepOnto: from (0,1) the House's nearest tiles tie at (1,1) and (1,2); the order is y then x, so (1,1)", JSON.stringify(stepOnto(house, at(0, 1), tiles, R, none).tile) === JSON.stringify({ x: 1, y: 1, z: 0 }));
check("stepOnto: a tile with a piece on it is skipped, the next free one is taken", (stepOnto(house, at(0, 1), tiles, R, (t) => t.x === 1 && t.y === 1).tile || {}).y === 2);
check("stepOnto: all reachable tiles taken is 'No free tile'; shared tiles would allow it", stepOnto(house, at(0, 1), tiles, R, (t) => t.x === 1).reason === "No free tile" && !!stepOnto(house, at(0, 1), tiles, { ...R, shared_tiles: true }, () => true).tile);
check("stepOnto: out of reach is 'Too far'; on its tile it is 'Already inside' (a building) or 'Already here'", stepOnto(house, at(-3, -3), tiles, R, none).reason === "Too far" && stepOnto(house, at(2, 2), tiles, R, none).reason === "Already inside" && stepOnto(flower, at(-3, -3), tiles, R, none).reason === "Already here");
check("stepOnto: a 1x1 thing is that one tile; no diagonals means a diagonal is too far; a wider move_distance reaches the House's far side", stepOnto(flower, at(-2, -3), tiles, R, none).tile.x === -3 && stepOnto(flower, at(-2, -2), tiles, { ...R, diagonal_moves: false }, none).reason === "Too far" && stepOnto(house, at(-1, 1), tiles, { ...R, move_distance: 2 }, none).tile.x === 1);
check("stepOnto: another level, or a tile that is not charted, is not reachable", stepOnto(house, at(0, 1, 1), tiles, R, none).reason === "Too far" && stepOnto(house, at(0, 1), [], R, none).reason === "Too far");
// The House at 4x4 (Buster, 2026-12-02), anchored at 4,-3 (x 4..7, y -3..0): every rule above reads the structure's own w and h, so a bigger building is the same rule.
const big = { id: 1, name: "House", w: 4, h: 4, at: { x: 4, y: -3, z: 0 } };
const bigTiles = []; for (let x = 2; x <= 9; x++) for (let y = -5; y <= 2; y++) bigTiles.push({ x, y, z: 0 });
check("a 4x4 House is a building; a piece on any of its 16 tiles is inside it, none of the 20 around it is", isBuilding(big) && (() => { let n = 0, out = 0; for (let x = 3; x <= 8; x++) for (let y = -4; y <= 1; y++) { const inside = insideOf(at(x, y), [big]) === big; const on = x >= 4 && x <= 7 && y >= -3 && y <= 0; if (inside !== on) return false; if (on) n++; else out++; } return n === 16 && out === 20; })());
check("stepOnto a 4x4 House: from 3,-1 three tiles tie at one step (4,-2, 4,-1 and 4,0) and the order is y then x, so 4,-2; from 1,-1 it is 3 steps away, 'Too far' at move_distance 2; from inside it is 'Already inside'", JSON.stringify(stepOnto(big, at(3, -1), bigTiles, R, none).tile) === JSON.stringify({ x: 4, y: -2, z: 0 }) && stepOnto(big, at(1, -1), bigTiles, { ...R, move_distance: 2 }, none).reason === "Too far" && stepOnto(big, at(5, -1), bigTiles, R, none).reason === "Already inside");
process.exit(bad ? 1 : 0);
