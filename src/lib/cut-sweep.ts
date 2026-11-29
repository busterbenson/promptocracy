// The one-time operator sweep that cuts the drawings made before every drawing was cut when it is drawn (rule 801.5; scripts/cut-drawings.mjs
// calls the moderator routes in src/routes/api-moderator.ts, which use this). It never writes an original: a cut is a sibling object and an
// art_cuts row, and `uncut` takes them away again.
import { CUT_VERSION, UNCUT_KINDS } from "../../public/js/cutout.js";
import { HASH } from "./art.js";
import { entriesOf } from "./art";
import { catalogFor } from "../routes/api-catalog";
import { Env } from "./util";

export type Candidate = { hash: string; kind: string | null; entry: string; ticket: string | null; source: "catalog" | "saved" | "draft"; cut: string | null };

/**
 * Every drawing of a game that should have a cut: the hashes its catalog.json names (kind from the entry), every drawing a player saved
 * (kind from the entry of the ticket's `makes`), and with `drafts` the newest drawing of each entry of an open Draft (the owner sees it in the
 * Workshop). A tile is left out. `cut` is the state of its art_cuts row at the current version, or null when it has none. Reads only.
 * @rule 801.5
 */
export async function cutCandidates(env: Env, game: any, drafts: boolean): Promise<Candidate[]> {
  const out = new Map<string, Candidate>();
  const add = (c: Omit<Candidate, "cut">) => { if (HASH.test(c.hash) && !UNCUT_KINDS.includes(c.kind ?? "") && !out.has(c.hash)) out.set(c.hash, { ...c, cut: null }); };
  for (const e of catalogFor(game).entries as any[]) for (const d of e.art?.saved ?? []) if (typeof d?.key === "string") add({ hash: d.key, kind: e.kind ?? null, entry: e.id ?? e.name, ticket: null, source: "catalog" });
  const refs = ((await env.DB.prepare("SELECT r.hash AS hash, r.entry_name AS entry_name, r.saved AS saved, r.id AS id, t.number AS number, t.state AS state, t.makes AS makes FROM art_refs r JOIN tickets t ON t.id = r.ticket_id WHERE r.game_id = ? ORDER BY r.id DESC").bind(game.id).all()).results ?? []) as any[];
  const kindOf = (r: any) => { try { return entriesOf(JSON.parse(r.makes || "[]")).find((e) => e.name.toLowerCase() === r.entry_name.toLowerCase())?.kind ?? null; } catch { return null; } };
  const newest = new Set<string>(), saved = new Set<string>(refs.filter((r) => r.saved).map((r) => r.hash));
  for (const e of catalogFor(game).entries as any[]) for (const d of e.art?.saved ?? []) if (typeof d?.key === "string") saved.add(d.key);
  for (const r of refs) {
    if (r.saved) add({ hash: r.hash, kind: kindOf(r), entry: r.entry_name, ticket: `W${r.number}`, source: "saved" });
    else if (drafts && r.state === "Draft" && !saved.has(r.hash) && !newest.has(`${r.number}|${r.entry_name.toLowerCase()}`)) { newest.add(`${r.number}|${r.entry_name.toLowerCase()}`); add({ hash: r.hash, kind: kindOf(r), entry: r.entry_name, ticket: `W${r.number}`, source: "draft" }); }
  }
  const list = [...out.values()];
  // One R2 list per prefix, not one head per row: a Worker call is limited to 1000 subrequests and a game can hold hundreds of drawings. A saved
  // drawing's picture is art/cut/<hash>; a draft's is tmp/cut/<hash>.
  const have = { art: null as Set<string> | null, tmp: null as Set<string> | null };
  const keys = async (prefix: string) => { const got = new Set<string>(); let cursor: string | undefined; do { const l: any = await env.ART.list({ prefix, cursor, limit: 1000 }); for (const o of l.objects) got.add(o.key.slice(prefix.length)); cursor = l.truncated ? l.cursor : undefined; } while (cursor); return got; };
  for (let i = 0; i < list.length; i += 50) {
    const part = list.slice(i, i + 50);
    const rows = ((await env.DB.prepare(`SELECT hash, state FROM art_cuts WHERE version = ? AND hash IN (${part.map(() => "?").join(", ")})`).bind(CUT_VERSION, ...part.map((c) => c.hash)).all()).results ?? []) as any[];
    for (const r of rows) {
      const c = out.get(r.hash)!;
      c.cut = r.state;
      // a stored cut whose picture is missing (a copy that failed, an object that expired) is not cut: --apply makes it again
      if (r.state === "done" || r.state === "edge") {
        const saved = c.source !== "draft";
        const set = saved ? (have.art ??= await keys("art/cut/")) : (have.tmp ??= await keys("tmp/cut/"));
        if (!set.has(c.hash)) c.cut = null;
      }
    }
  }
  return list;
}
