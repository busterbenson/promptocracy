// The stored cut-out of a drawing, from its bytes (rule 801.2): decode the picture the model made, cut it with the ONE shared cutter
// (public/js/cutout.js, the same module the board uses in the browser), encode the result as a PNG. Pure JavaScript libraries only (jpeg-js,
// fast-png): a Worker has no canvas. It runs where the drawing is made, and in node for the tests and the operator script's dry run.
import jpeg from "jpeg-js";
import { decode as decodePng, encode as encodePng } from "fast-png";
import { cutDrawing } from "../../public/js/cutout.js";

/** The most pixels a picture may have to be cut (the model's are 1024 x 1024 or 1024 x 768): a larger one is not decoded (memory). */
export const MAX_PIXELS = 2048 * 2048;

/** Bytes to an RGBA picture {data, width, height}: JPEG and PNG (every model's output today), else null (WebP is not decoded). @rule 801.2 */
export function decodeImage(bytes) {
  try {
    if (bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
      const r = jpeg.decode(bytes, { useTArray: true, formatAsRGBA: true, maxResolutionInMP: 5 });
      return r.width * r.height <= MAX_PIXELS ? { data: new Uint8ClampedArray(r.data.buffer, r.data.byteOffset, r.data.byteLength), width: r.width, height: r.height } : null;
    }
    if (bytes.length > 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
      const p = decodePng(bytes);
      if (p.width * p.height > MAX_PIXELS || p.depth !== 8 && p.depth !== 16) return null;
      const n = p.width * p.height, out = new Uint8ClampedArray(n * 4), src = p.data, ch = p.channels, sh = p.depth === 16 ? 8 : 0;
      const at = (i) => (sh ? src[i] >> sh : src[i]);   // fast-png gives 16-bit samples as Uint16
      for (let i = 0; i < n; i++) {
        if (ch >= 3) { out[i * 4] = at(i * ch); out[i * 4 + 1] = at(i * ch + 1); out[i * 4 + 2] = at(i * ch + 2); out[i * 4 + 3] = ch === 4 ? at(i * ch + 3) : 255; }
        else { const v = at(i * ch); out[i * 4] = out[i * 4 + 1] = out[i * 4 + 2] = v; out[i * 4 + 3] = ch === 2 ? at(i * ch + 1) : 255; }
      }
      if (p.palette && ch === 1) return null;   // an indexed PNG: the model never makes one
      return { data: out, width: p.width, height: p.height };
    }
  } catch { /* undecodable: unsupported */ }
  return null;
}

/**
 * Cuts a drawing's bytes: {state, png, stance, cleared, figure}. `state` is cutDrawing's (done, edge, nopage, thin; tile for a tile kind)
 * or `unsupported` for bytes that are not a JPEG or PNG. `png` is set only for a state that stores a cut (done, edge). Never throws.
 * @rule 801.2
 */
export function cutBytes(bytes, kind) {
  if (kind === "tile") return { state: "tile" };
  const img = decodeImage(bytes);
  if (!img) return { state: "unsupported" };
  const r = cutDrawing(img, kind);
  if (!r.cut) return { state: r.state, cleared: r.cleared, figure: r.figure };
  return { state: r.state, png: encodePng({ width: r.cut.width, height: r.cut.height, data: r.cut.data, channels: 4, depth: 8 }), stance: r.stance, cleared: r.cleared, figure: r.figure };
}
