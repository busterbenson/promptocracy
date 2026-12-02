// The stored cut-out of every drawing (rule 801.2): what is made, kept and read. The cutter itself is public/js/cutout.js (the same module the
// board's browser path uses); src/lib/art-cut.js decodes, cuts and encodes. The original drawing, its hash and every catalog.json are never
// touched: a cut is a sibling object keyed by the ORIGINAL's hash (tmp/cut/<hash> while the drawing is unsaved, art/cut/<hash> once saved)
// plus an art_cuts row (migration 0031). Every state is a recorded outcome, never a thrown error; a view with no cut shows the original.
import { CUT_VERSION } from "../../public/js/cutout.js";
import { HASH, artCutKey, artKey, tmpCutKey, tmpKey } from "./art.js";
import { cutBytes } from "./art-cut.js";
import { Env, nowIso } from "./util";

/** The states that have a stored picture. */
export const STORED = ["done", "edge"];
/** The states a drawing fails its cut with: the draw says so (art.ts), as for a failed look; nothing redraws it by itself. `unsupported` (a format the cutter cannot
 * read, e.g. WebP) is not one: another draw in the same format could not do better, so it would only spend a second model call. */
export const CUT_FAILED = ["nopage", "thin", "edge"];
export type Cut = { state: string; stance?: any; cleared?: number; figure?: number };

const PNG = { httpMetadata: { contentType: "image/png" } };

/** The cut row of a drawing at the current version, or null. */
async function rowOf(env: Env, hash: string): Promise<any | null> {
  return (await env.DB.prepare("SELECT * FROM art_cuts WHERE hash = ? AND version = ?").bind(hash, CUT_VERSION).first()) ?? null;
}
const stanceOf = (r: any) => (r.w ? { w: r.w, h: r.h, cx: r.cx, cy: r.cy, rx: r.rx, top: r.top, front: r.front } : undefined);

/**
 * Makes sure a drawing has its cut (rule 801.2): idempotent, a row at the current CUT_VERSION means done. `kind` is the entry's catalog kind
 * (a tile is never cut; any other kind, or none, is cut the same way). The cut is read from the drawing's bytes (art/ first, then tmp/) and
 * stored beside it. Returns the state, or `gone` when no picture exists any more (nothing recorded, so a later call can try again). A stored
 * cut whose object is missing (a copy that never happened) is made again. Never throws: a failure is the state `error`, not recorded.
 * @rule 801.2
 */
export async function ensureCut(env: Env, hash: string, kind: string | null, nowMs = Date.now()): Promise<Cut> {
  try {
    if (!HASH.test(hash)) return { state: "gone" };
    if (kind === "tile") return { state: "tile" };
    const saved = !!(await env.ART.head(artKey(hash)));
    const have = await rowOf(env, hash);
    if (have && have.state !== "error") {
      if (!STORED.includes(have.state)) return { state: have.state, cleared: have.cleared, figure: have.figure };
      if (await env.ART.head(artCutKey(hash))) return { state: have.state, stance: stanceOf(have), cleared: have.cleared, figure: have.figure };
      const t = saved ? await env.ART.get(tmpCutKey(hash)) : null;
      if (t) { await env.ART.put(artCutKey(hash), await t.arrayBuffer(), PNG); return { state: have.state, stance: stanceOf(have), cleared: have.cleared, figure: have.figure }; }
      if (!saved && (await env.ART.head(tmpCutKey(hash)))) return { state: have.state, stance: stanceOf(have), cleared: have.cleared, figure: have.figure };
    }
    const src = (await env.ART.get(artKey(hash))) ?? (await env.ART.get(tmpKey(hash)));
    if (!src) return { state: "gone" };
    const r = cutBytes(new Uint8Array(await src.arrayBuffer()), kind);
    if (r.png) {
      // the cut picture first, then the row that says it exists: a row with no picture is never left behind
      await env.ART.put(saved ? artCutKey(hash) : tmpCutKey(hash), r.png, PNG);
    }
    const s: any = r.stance ?? {};
    await env.DB.prepare("INSERT OR REPLACE INTO art_cuts (hash, version, state, w, h, cx, cy, rx, top, front, cleared, figure, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
      .bind(hash, CUT_VERSION, r.state, s.w ?? null, s.h ?? null, s.cx ?? null, s.cy ?? null, s.rx ?? null, s.top ?? null, s.front ?? null, r.cleared ?? null, r.figure ?? null, nowIso(nowMs)).run();
    return { state: r.state, stance: r.stance, cleared: r.cleared, figure: r.figure };
  } catch (e: any) {
    console.error("art: a cut failed:", e?.message || "error");
    return { state: "error" };
  }
}

/** A drawing's cut goes with it when it is saved: ensureCut copies tmp/cut/<hash> to art/cut/<hash> when the row is there, and cuts afresh when it is
 * not, so art/cut/<hash> is never left without its art_cuts row. A tile has none. Never throws. @rule 801.2 */
export async function keepCut(env: Env, hash: string, kind: string | null): Promise<void> {
  await ensureCut(env, hash, kind);
}

/** The stance of every drawing in `hashes` that has a stored cut: Map<hash, stance>. One query. @rule 801.2 */
export async function cutsFor(env: Env, hashes: string[]): Promise<Map<string, any>> {
  const out = new Map<string, any>(), list = [...new Set(hashes.filter((h) => HASH.test(h)))];
  for (let i = 0; i < list.length; i += 50) {
    const part = list.slice(i, i + 50);
    const rows = ((await env.DB.prepare(`SELECT * FROM art_cuts WHERE version = ? AND state IN ('done', 'edge') AND hash IN (${part.map(() => "?").join(", ")})`).bind(CUT_VERSION, ...part).all()).results ?? []) as any[];
    for (const r of rows) { const st = stanceOf(r); if (st) out.set(r.hash, st); }   // a row with no stance is no cut: nothing could stand it
  }
  return out;
}

/**
 * Takes the cuts of these drawings away (the sweep's --undo): their rows and their pictures. The originals are never touched. A drawing's hash
 * is global (the same bytes are one object for every game), so a hash that another game's art_refs also names, or `keep` (the hashes other games' catalog.json name), keeps its cut. Returns how many.
 * @rule 801.5
 */
export async function uncut(env: Env, hashes: string[], gameId: string, keep: Set<string> = new Set()): Promise<number> {
  let n = 0;
  for (const h of hashes) {
    if (!HASH.test(h) || keep.has(h)) continue;
    if (await env.DB.prepare("SELECT 1 AS x FROM art_refs WHERE hash = ? AND game_id != ? LIMIT 1").bind(h, gameId).first()) continue;
    await env.ART.delete(artCutKey(h)); await env.ART.delete(tmpCutKey(h));
    const r: any = await env.DB.prepare("DELETE FROM art_cuts WHERE hash = ?").bind(h).run();
    n += r?.meta?.changes > 0 ? 1 : 0;
  }
  return n;
}
