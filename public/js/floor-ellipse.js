// The floor ellipse a figure stands in (Buster, 2026-11-22: "the ellipses strategy"). Pure (no DOM): the board uses it on a cut
// creature or structure drawing in the browser (pieces.js), and scripts/piece-footprint.mjs on the traced player pieces, so every
// figure stands on its tile by the same rule.

// The board's tile is a square seen at elevation ~42 degrees, so a circle on the floor is drawn sin(42) as deep as it is wide
// (HH / HW in public/js/pieces.js: 18.74 / 28 = 0.669).
export const FLOOR_RATIO = Math.sin(42 * Math.PI / 180);
// The ground-contact band: the bottom 16% of the figure. A column whose lowest opaque pixel is in it touches the floor. A far
// foot stands behind the near one, so its lowest pixel is higher on screen: 12% saw only the near boot of the astronaut and the
// diver, and stopped short of the osprey's far toes. Wider bands start catching what hangs low but stands off the floor (the crow's belly and the diver's
// suit at 18%, the robot's side panel at 22%).
export const CONTACT_BAND = 0.16;
export const MAX_BAND = 0.3;
// A side-on four-legged figure stands on its paws seen from above at an angle: the far paws are drawn higher on the page than the near
// ones (Charlie's back paws end a quarter of his height above his front paw), so no band reaches them. Instead a column past either
// end of the contact joins it when its lowest pixel lies inside the floor ellipse the contact would have with that column in it, the
// ellipse grown by REACH_SLACK (a foot's end sits on the ellipse's rim, drawn a few pixels off the line). A tail, a head or a raised
// limb sits above that ellipse, so it never joins.
export const REACH_SLACK = 1.12;
export const GAP_RISE = 0.1;

// Each column's lowest opaque pixel (-1 for an empty column), the figure's top row and the row below its bottom.
export function profile(mask, w, h) {
  const low = new Int32Array(w).fill(-1);
  for (let x = 0; x < w; x++) for (let y = h - 1; y >= 0; y--) if (mask[y * w + x]) { low[x] = y; break; }
  let top = h;
  for (let i = 0; i < mask.length && top === h; i++) if (mask[i]) top = Math.floor(i / w);
  return { low, top, bottom: Math.max(...low) + 1 };
}

/**
 * The floor ellipse: the circle on the floor a figure stands in, drawn as the board draws a circle on its floor (FLOOR_RATIO
 * as deep as it is wide). Fitted to the drawing:
 * - its two ends are the widest floor contact: the left-most and right-most columns whose lowest pixel is in the contact
 *   band, all feet together (a near foot, a far foot, a hem, a haunch on the floor);
 * - its front (lowest) point is on the visible bottom of the base or feet;
 * - it is as wide as that contact, so it is width x FLOOR_RATIO deep, and its centre is half that above the front, across at
 *   the contact's middle.
 * The band starts at `band` of the figure and grows to the ellipse's own half depth when that is deeper: the side of a
 * round base (a pawn, a belly) meets the floor at the ellipse's widest point, half its depth above the front, so a fixed band
 * would cut the base short. It stops growing at MAX_BAND.
 * `reach` false skips the paw reach below: the fit the stored cuts of version 1 were made with (the re-sweep's dry run compares the two).
 * `mask` is one byte per pixel, row by row, non-zero where the figure is. Returns { cx, cy, rx, ry, left, right, front, top }
 * in the mask's units, or null for an empty mask.
 */
export function floorEllipse(mask, w, h, band = CONTACT_BAND, reach = true) {
  const { low, top, bottom } = profile(mask, w, h), tall = bottom - top;
  if (!(bottom > 0) || top >= h) return null;
  let b = band * tall, left = 0, right = 0;
  for (let i = 0; i < 20; i++) {
    const touch = [...low.keys()].filter((x) => low[x] >= 0 && low[x] + 1 >= bottom - b);
    left = touch[0]; right = touch[touch.length - 1] + 1;
    const want = Math.min((right - left) * FLOOR_RATIO / 2, MAX_BAND * tall);
    if (want <= b + 0.5) break;
    b = want;
  }
  // Reach: grow the contact outward over every column whose lowest pixel is inside the floor ellipse it would then have. The nearest
  // column that qualifies is not the one wanted (a belly or a haunch qualifies long before the far paw), so each side takes the
  // farthest column that does, then the other side is tried again against the wider ellipse, until neither moves.
  const inside = (l, r, x) => {
    // ... and only a paw: a column the contact is parted from by a gap (the profile between rises by GAP_RISE of the figure's
    // height), so a wide body, a hem or a long wing never counts as feet.
    const a = Math.min(x, x < left ? left : right - 1), b = Math.max(x, x < left ? left : right - 1);
    let ridge = Infinity; for (let k = a; k <= b; k++) ridge = Math.min(ridge, low[k] < 0 ? Infinity : low[k]);
    if (!(ridge <= low[x] - GAP_RISE * tall)) return false;
    const rx = (r - l) / 2 * REACH_SLACK, ry = rx * FLOOR_RATIO, dx = x + 0.5 - (l + r) / 2, dy = low[x] + 1 - (bottom - (r - l) / 2 * FLOOR_RATIO);
    return (dx / rx) ** 2 + (dy / ry) ** 2 <= 1;
  };
  for (let moved = reach; moved;) {
    moved = false;
    let l = left, r = right;
    for (let x = 0; x < left; x++) if (low[x] >= 0 && inside(x, right, x)) { l = x; break; }
    for (let x = w - 1; x >= right; x--) if (low[x] >= 0 && inside(left, x + 1, x)) { r = x + 1; break; }
    if (l !== left || r !== right) { left = l; right = r; moved = true; }
  }
  const rx = (right - left) / 2, ry = rx * FLOOR_RATIO;
  return { cx: (left + right) / 2, cy: bottom - ry, rx, ry, left, right, front: bottom, top };
}
