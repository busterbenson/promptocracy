// The one way every view picks the picture of a drawing (rule 801.2): the stored cut-out when the drawing has one, else the drawing as served.
// A drawing's address is /<slug>/art/<hash>; its cut-out is the same address plus /cut (src/routes/api-art.ts). Whichever way a view learned
// that a cut exists (the board's `cut: {art, stance}`, a catalog or ticket drawing's `cut: true`), it asks here, so no view has its own
// rule and no kind of thing (creature, structure, item, feature) is special. Pure: no DOM, no network.
// @rule 801.2
export const ART_ADDR = /^\/[A-Za-z0-9_-]+\/art\/[0-9a-f]{64}$/;
const CUT_ADDR = /^\/[A-Za-z0-9_-]+\/art\/[0-9a-f]{64}\/cut$/;

/** The address to show for a drawing at `addr`: its cut-out when `cut` says one is stored (true, or the board's {art, stance}), else `addr`. */
export function artSrc(addr, cut) {
  if (typeof addr !== "string" || !ART_ADDR.test(addr)) return addr;
  if (cut && typeof cut === "object") return typeof cut.art === "string" && CUT_ADDR.test(cut.art) ? cut.art : addr;
  return cut === true ? addr + "/cut" : addr;
}
/** Whether `artSrc(addr, cut)` is a stored cut-out (the CSS class `cut` goes on its <img>: contain, padded, never cropped). */
export const isCut = (addr, cut) => artSrc(addr, cut) !== addr;
/** The stored cut of a board thing ({art, cut: {art, stance}}): {href, stance}, or null when it has none (or the API's stance is not usable). */
export function storedCut(o) {
  const c = o && o.cut, st = c && c.stance;
  if (!c || !isCut(o.art, c) || !st) return null;
  for (const k of ["w", "h", "cx", "cy", "rx", "top", "front"]) if (!Number.isFinite(st[k])) return null;
  return { href: c.art, stance: st };
}
