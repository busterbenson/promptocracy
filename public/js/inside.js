// Who is "inside" a building. Display only: nothing about movement, bites or refuge changes (Rickshaw 608: a structure's tiles stay open to walk on).
// A piece (a player, a Ghost) or a creature whose tile is one of a BUILDING's tiles is inside it: the board does not draw it, the building's card lists it.
// A thing on the ground (the lying Flower, the Chest) is not a building: a piece on it is drawn on top, as before.
//
// The rule, in ONE place: a structure is a building when it covers more than one tile, or its catalog attrs say `building: true` (the Worker
// sends that as `building` on each structure in /api/board), so a game can make a 1x1 hut a building by data alone.
//
// Who may SEE who is inside is also one place: `canSeeInside`. Today it is everyone. Rule 508 (what is inside the House is hidden from anyone not next to
// it; creatures stay visible) changes only that function and the server's /api/board.

/** A structure is a building when it covers more than one tile, or its entry says `building: true`. */
export const isBuilding = (o) => !!o && ((o.w || 1) * (o.h || 1) > 1 || o.building === true);

const covers = (o, at) => at.z === o.at.z && at.x >= o.at.x && at.x < o.at.x + (o.w || 1) && at.y >= o.at.y && at.y < o.at.y + (o.h || 1);

/** The building a piece, Ghost or creature (anything with `at`) is inside, or null. Not about who can see it: the board draws nobody who is inside. */
export function insideOf(piece, structures) {
  const at = piece && piece.at;
  return at ? (structures || []).find((o) => isBuilding(o) && covers(o, at)) || null : null;
}

/** Whether `viewer` ({ me: color key or null }) may see `occupant` ({ kind: "player" | "creature", piece }) in `structure`. Today: all. The 508 hook. */
// eslint-disable-next-line no-unused-vars
export const canSeeInside = (viewer, structure, occupant, board) => true;

/** The occupants of a building the viewer can see, players first then creatures: [{ kind: "player", piece } | { kind: "creature", piece }]. */
export function occupantsOf(structure, board, viewer = {}) {
  const all = [...(board.pieces || []).map((piece) => ({ kind: "player", piece })), ...(board.creatures || []).map((piece) => ({ kind: "creature", piece }))];
  return all.filter((o) => insideOf(o.piece, [structure]) === structure && canSeeInside(viewer, structure, o, board));
}

/** The building a PLAYER's piece is in, as far as the viewer can see: null when not inside or hidden from this viewer. */
export function visibleBuildingOf(piece, board, viewer = {}) {
  const o = insideOf(piece, board.structures);
  return o && canSeeInside(viewer, o, { kind: "player", piece }, board) ? o : null;
}
