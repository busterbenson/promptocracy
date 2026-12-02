// In-context previews of staged catalog drawings (art gates, Buster 2026-12-02): before a drawing goes live, see it placed the way the board will place it.
// `renderPreviews` writes, per drawn entry, <id>-<390|1280>-<light|dark>.png: the drawing on a patch of land next to a player's piece and the game's House
// (the real sizing code of public/js/pieces.js, the drawing's stored cut and stance from the Worker's own cutter, the site's stylesheet), plus the catalog card's thumbnail sizes. The
// browser work is scripts/art-preview.py (Playwright; nothing is served on a port and nothing leaves the machine). scripts/catalog-art.mjs --stage calls it.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync, readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { cutBytes } from "../src/lib/art-cut.js";

const HERE = dirname(fileURLToPath(import.meta.url));
/** The Python that has Playwright: ART_PREVIEW_PYTHON, else PYTHON (CI sets it, tests/lib.mjs), else the framework Python the browser tests use on the Mac mini, else python3. */
export const previewPython = () => process.env.ART_PREVIEW_PYTHON || process.env.PYTHON || ["/Library/Frameworks/Python.framework/Versions/3.13/bin/python3"].find((p) => { try { readFileSync(p); return true; } catch { return false; } }) || "python3";
const sha = (b) => createHash("sha256").update(b).digest("hex");
/** A structure's footprint from the entry's attrs ("2x1" text or {w, h}); 1x1 when it has none. */
export function sizeOf(attrs) {
  const s = attrs?.size;
  const m = typeof s === "string" ? /^(\d)\s*[x×]\s*(\d)$/i.exec(s.trim()) : s && Number.isInteger(s.w) && Number.isInteger(s.h) ? [null, s.w, s.h] : null;
  return m ? { w: Number(m[1]), h: Number(m[2]) } : { w: 1, h: 1 };
}

/**
 * items: [{id, name, kind, scale, size, file, verdict, reason}] (file = the staged picture); house: {id, name, size, scale, file} or null (the game's House, as a size
 * reference: from its catalog entry, fetched from the public art route; null when the game has none). `sheet` also writes ONE comparison sheet of every item side by side at
 * its class size (`out`/comparison-sheet.png). Returns {<id>: {files, lines}} (and `__sheet: {file, lines}` with a sheet); throws with the page's
 * error when the browser step fails. Writes only inside `out`.
 */
export function renderPreviews({ items, house = null, out, slug = "game", sheet = false, python = previewPython() }) {
  if (!items.length) return {};
  for (const m of [...items, ...(house ? [house] : [])]) if (!/^[A-Za-z0-9_-]{1,12}$/.test(String(m.id))) throw new Error(`a preview id must be letters, digits, _ or - (got ${JSON.stringify(m.id)})`);   // it becomes part of a file name
  mkdirSync(out, { recursive: true });
  const work = mkdtempSync(join(tmpdir(), "art-preview-"));
  try {
    // The board is given each drawing's STORED cut and its floor ellipse by /api/board (the Worker's cutter, public/js/cutout.js cutDrawing, which trims the figure and
    // measures it); sizing uses that stance, which is not the one the browser would measure on the whole picture. So the preview cuts the picture here with the same
    // cutter and hands the page the same {cut, stance}. A state that stores nothing (nopage, thin, unsupported) has none, as on the board: the page cuts it itself.
    const withHash = (m) => {
      const bytes = readFileSync(m.file), r = ["structure", "creature"].includes(m.kind) ? cutBytes(bytes, m.kind) : { state: "uncut" };
      // named by the picture's hash, not the entry's id: a redraw of the House (S1) and the live House shown as the reference (also S1) are two pictures, and an
      // id-named file let the reference's cut overwrite the new drawing's, so the board showed the old House (12-02)
      const hash = sha(bytes);
      let cutFile = null;
      if (r.png && r.stance) { cutFile = join(work, `${hash}.cut.png`); writeFileSync(cutFile, Buffer.from(r.png)); }
      return { ...m, hash, cutFile, stance: cutFile ? r.stance : null, cutState: r.state };
    };
    const manifest = { out: resolve(out), slug, sheet: !!sheet, items: items.map(withHash), house: house ? withHash(house) : null };
    const mf = join(work, "manifest.json");
    writeFileSync(mf, JSON.stringify(manifest));
    const r = spawnSync(python, [join(HERE, "art-preview.py"), mf], { encoding: "utf8", timeout: 180_000, maxBuffer: 10 * 1024 * 1024 });
    if (r.status !== 0) throw new Error(`the preview browser step failed: ${String(r.stderr || r.error?.message || "").trim().split("\n").slice(-3).join(" | ")}`);
    return JSON.parse(r.stdout.trim().split("\n").pop());
  } finally { rmSync(work, { recursive: true, force: true }); }
}
