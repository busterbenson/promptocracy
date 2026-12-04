// Back-to-front order of what stands on the board, by footprint (Buster, 2026-12-04: "my piece is showing up behind the house").
// The board's convention: a smaller x + y is nearer the viewer. One such number per thing can't order a 1x1 piece against a 4x4 House (the House's number is its
// front corner's, so a piece standing beside its far end has a larger one and was drawn behind it). So two things are compared by their footprints: A is in front of B
// when A lies wholly at smaller x (A.x1 <= B.x0) or wholly at smaller y (A.y1 <= B.y0). When each is in front of the other by a different axis (one is left and
// back, the other right and front) their footprints do not overlap on screen, nothing orders them, and `d` (the old x + y) decides.
// An item is { x0, y0, x1, y1, d, on? }: the footprint [x0, x1) by [y0, y1), the tie-break depth (larger = further back), and `on`, the item it stands on, which it always draws in front of.
// Returns the items furthest back first. Never throws on a cycle (a long structure can make one): the furthest remaining item goes first.
const front = (a, b) => a.x1 <= b.x0 || a.y1 <= b.y0;

export function drawOrder(items) {
  const n = items.length, behind = items.map(() => []), waiting = new Array(n).fill(0);   // behind[i]: what i is in front of; waiting[i]: how many of those are not drawn yet
  const link = (i, j) => { behind[i].push(j); waiting[i]++; };   // i is in front of j
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
    const a = items[i], b = items[j];
    if (a.on === b) link(i, j);
    else if (b.on === a) link(j, i);
    else {
      const ab = front(a, b), ba = front(b, a);
      if (ab && !ba) link(i, j); else if (ba && !ab) link(j, i);
    }
  }
  const done = new Array(n).fill(false), out = [];
  const infront = items.map(() => []);
  behind.forEach((js, i) => js.forEach((j) => infront[j].push(i)));
  for (let k = 0; k < n; k++) {
    let pick = -1;
    for (let i = 0; i < n; i++) if (!done[i] && waiting[i] === 0 && (pick < 0 || items[i].d > items[pick].d)) pick = i;
    if (pick < 0) for (let i = 0; i < n; i++) if (!done[i] && (pick < 0 || items[i].d > items[pick].d)) pick = i;   // a cycle
    done[pick] = true; out.push(items[pick]);
    for (const i of infront[pick]) waiting[i]--;
  }
  return out;
}
