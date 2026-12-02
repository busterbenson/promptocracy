#!/usr/bin/env node
// The operator's one-time change of a PLACED structure's footprint (rules 701.5, 704.1; Buster, 2026-12-02: "change the house (and large things) to take up 4x4 tiles instead of 2x2"). Not a rule and not
// code that runs on its own: the game's rules never call it. A structure's row in `structures` holds the size it was placed with (w, h) and its anchor (x, y: the footprint's lowest x and y, tiles x..x+w-1 by y..y+h-1),
// and nothing in the game changes it afterwards, so growing the House takes this: it rewrites that row and CHARTS every tile the bigger footprint covers that is not charted yet (a blank tile, as chartTile does,
// src/lib/board.ts), so no hole is left under or beside the structure. It touches nothing else: no piece, creature, catalog entry or rule.
//
//   node scripts/resize-structure.mjs <slug> <structure id> --w 4 --h 4 [--x X --y Y]            dry run (the default): before/after, tiles it would chart, who ends up inside
//   node scripts/resize-structure.mjs <slug> <structure id> --w 4 --h 4 [--x X --y Y] --apply    does it, then reads it back
//
// --x/--y default to the structure's own anchor (it grows up and out from that corner). The database is the real one: `wrangler d1 execute <--db, default promptocracy> --remote` from this repo (its wrangler.toml
// names the database; for the PREVIEW database pass `--db promptocracy-preview --config wrangler.preview-migrations.toml`, the same file the migrations use), or a LOCAL state folder with `--local <dir>` (the tests' way; never remote). It REFUSES (nothing written) when the new footprint overlaps another live
// structure, when the structure is gone or is not the one named, or when the sizes are not whole numbers from 1 to 8. The update only fires on the row exactly as the dry run read it (same anchor and size), and the
// tile inserts are INSERT OR IGNORE, so a second run after a half-finished one finishes it and a second run after a finished one changes nothing. Every number printed is a read, not an echo of the arguments.
//
// Read this before running it: the DRY RUN reads the real database (production unless --local / --db say otherwise; reads only). Pieces and creatures that already stand on the new footprint are allowed, and are
// listed (a normal placement, src/engine/capabilities/structures.js, forbids them; here the structure grows over them and they are "inside" it, public/js/inside.js). A charted tile under the footprint keeps its tile entry.
import { execFileSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { coordLabel } from "../src/lib/geometry.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const MAX_SIDE = 8;
const int = (v) => (typeof v === "string" && /^-?\d+$/.test(v.trim()) ? Number(v) : typeof v === "number" ? v : NaN);
const q = (s) => `'${String(s).replace(/'/g, "''")}'`;
const cells = (x, y, w, h) => { const out = []; for (let dy = 0; dy < h; dy++) for (let dx = 0; dx < w; dx++) out.push([x + dx, y + dy]); return out; };
const covers = (s, x, y) => x >= s.x && x < s.x + s.w && y >= s.y && y < s.y + s.h;

/** The database: `run(sql)` -> the rows of the first statement. local: a state folder's D1 file (no network); otherwise wrangler against the real one. */
/** The rows of the first statement from `wrangler d1 execute --json` output: the JSON array is the first line that starts `[` followed by `{` or `]` (wrangler may print `[wrangler:info]` lines and warnings before it). */
export function parseWrangler(out) {
  const i = String(out).search(/^\[(?=\s*[{\]])/m);
  if (i < 0) throw new Error(`no JSON in wrangler's output: ${String(out).slice(0, 200)}`);
  return JSON.parse(String(out).slice(i))[0]?.results ?? [];
}
/** The wrangler arguments for one remote statement (exported for the test: the remote path itself is never run by the tests). */
export const remoteArgs = ({ sql, db = "promptocracy", env = null, config = null }) => ["wrangler", "d1", "execute", db, "--remote", "--json", "--command", sql, ...(env ? ["--env", env] : []), ...(config ? ["--config", config] : [])];
export function openDb({ local = null, db = "promptocracy", env = null, config = null } = {}) {
  if (local) {
    let mod;
    return async (sql) => { mod ??= await import("./local-d1.mjs"); return mod.localD1(local, sql); };
  }
  return async (sql) => {
    const args = remoteArgs({ sql, db, env, config });
    const out = execFileSync("npx", args, { cwd: ROOT, encoding: "utf8", timeout: 120000, env: { ...process.env, CI: "1", NO_COLOR: "1", WRANGLER_SEND_METRICS: "false" } });
    return parseWrangler(out);
  };
}

/** Reads what the change would do. Throws on a refusal. Pure over `run`. */
export async function plan({ run, slug, id, w, h, x = null, y = null }) {
  for (const [k, v] of [["w", w], ["h", h]]) if (!Number.isInteger(v) || v < 1 || v > MAX_SIDE) throw new Error(`--${k} must be a whole number from 1 to ${MAX_SIDE}`);
  if (!Number.isInteger(id) || id < 1) throw new Error("the structure id must be a whole number (the row id in `structures`)");
  const g = (await run(`SELECT id, slug, status FROM games WHERE slug = ${q(slug)}`))[0];
  if (!g) throw new Error(`no game "${slug}"`);
  const before = (await run(`SELECT id, entry_id, x, y, z, w, h, placed_day, gone_day FROM structures WHERE game_id = ${q(g.id)} AND id = ${id}`))[0];
  if (!before) throw new Error(`game ${slug} has no structure row ${id}`);
  if (before.gone_day !== null && before.gone_day !== undefined) throw new Error(`structure ${id} (${before.entry_id}) is gone (day ${before.gone_day}); nothing to resize`);
  const nx = x ?? before.x, ny = y ?? before.y;
  if (!Number.isInteger(nx) || !Number.isInteger(ny)) throw new Error("--x and --y must be whole numbers");
  const after = { ...before, x: nx, y: ny, w, h };
  const z = before.z;
  const want = cells(nx, ny, w, h);
  const charted = new Set((await run(`SELECT x, y FROM tiles WHERE game_id = ${q(g.id)} AND z = ${z} AND x BETWEEN ${nx} AND ${nx + w - 1} AND y BETWEEN ${ny} AND ${ny + h - 1}`)).map((r) => `${r.x},${r.y}`));
  const missing = want.filter(([cx, cy]) => !charted.has(`${cx},${cy}`));
  const others = (await run(`SELECT id, entry_id, x, y, z, w, h FROM structures WHERE game_id = ${q(g.id)} AND gone_day IS NULL AND id <> ${id} AND z = ${z}`));
  const conflicts = others.filter((o) => want.some(([cx, cy]) => covers(o, cx, cy)));
  const inBox = `x BETWEEN ${nx} AND ${nx + w - 1} AND y BETWEEN ${ny} AND ${ny + h - 1} AND z = ${z}`;
  const players = await run(`SELECT display_name AS name, x, y, hearts, dead_day FROM players WHERE game_id = ${q(g.id)} AND ${inBox} ORDER BY turn_order`);
  const creatures = await run(`SELECT id, entry_id, x, y, hearts FROM creatures WHERE game_id = ${q(g.id)} AND gone_day IS NULL AND ${inBox} ORDER BY id`);
  const was = (p) => covers(before, p.x, p.y);
  return { game: g, before, after, missing, conflicts, players: players.map((p) => ({ ...p, wasInside: was(p) })), creatures: creatures.map((c) => ({ ...c, wasInside: was(c) })) };
}

/** The statements that do it: chart what is missing (blank tiles, as chartTile), then the guarded update. */
export function statements(p, now = new Date().toISOString()) {
  const { game, before, after, missing } = p;
  const out = missing.map(([cx, cy]) => `INSERT OR IGNORE INTO tiles (game_id, x, y, z, charted_at, entry_id) VALUES (${q(game.id)}, ${cx}, ${cy}, ${after.z}, ${q(now)}, NULL)`);
  // fires only on the row as it was read AND while no other live structure overlaps the new footprint (one placed between the dry run and --apply is not built over)
  const free = `NOT EXISTS (SELECT 1 FROM structures o WHERE o.game_id = ${q(game.id)} AND o.gone_day IS NULL AND o.id <> ${before.id} AND o.z = ${after.z} AND o.x < ${after.x + after.w} AND o.x + o.w > ${after.x} AND o.y < ${after.y + after.h} AND o.y + o.h > ${after.y})`;
  out.push(`UPDATE structures SET x = ${after.x}, y = ${after.y}, w = ${after.w}, h = ${after.h} WHERE game_id = ${q(game.id)} AND id = ${before.id} AND gone_day IS NULL AND x = ${before.x} AND y = ${before.y} AND w = ${before.w} AND h = ${before.h} AND ${free}`);
  return out;
}

/** The lines a plan prints. */
export function describe(p) {
  const { before: b, after: a } = p;
  const box = (s) => `${s.w}x${s.h} at x=${s.x}, y=${s.y} (${coordLabel(s.x, s.y)}), covers x ${s.x}..${s.x + s.w - 1}, y ${s.y}..${s.y + s.h - 1}`;
  const L = [`game ${p.game.slug} (${p.game.status}): structure row ${b.id}, entry ${b.entry_id}, z ${b.z}, placed day ${b.placed_day}`, `  before: ${box(b)}`, `  after:  ${box(a)}`];
  L.push(p.missing.length ? `  tiles it would CHART (${p.missing.length}, blank, so no hole is left): ${p.missing.map(([x, y]) => `${x},${y} (${coordLabel(x, y)})`).join("; ")}` : "  tiles to chart: none (every tile of the footprint is charted already)");
  if (p.conflicts.length) L.push(`  REFUSED: the new footprint overlaps another live structure: ${p.conflicts.map((o) => `row ${o.id} ${o.entry_id} (${o.w}x${o.h} at ${o.x},${o.y})`).join("; ")}`);
  const who = (label, rows, name) => rows.length ? `  ${label} standing on the new footprint (${rows.length}): ${rows.map((r) => `${name(r)} at ${r.x},${r.y}${r.wasInside ? "" : " (NEW: not inside before)"}`).join("; ")}` : `  ${label} standing on the new footprint: none`;
  L.push(who("pieces", p.players, (r) => `${r.name}${r.dead_day ? " (dead)" : ""}`));
  L.push(who("creatures", p.creatures, (r) => `${r.entry_id}#${r.id}`));
  return L;
}

/** Does it, then reads it back. Returns the plan's `after` as read. */
export async function apply(p, run, now) {
  if (p.conflicts.length) throw new Error("refused: the new footprint overlaps another live structure");
  for (const s of statements(p, now)) await run(s);
  const row = (await run(`SELECT x, y, z, w, h, gone_day FROM structures WHERE game_id = ${q(p.game.id)} AND id = ${p.before.id}`))[0];
  const { after: a } = p;
  if (!row || row.x !== a.x || row.y !== a.y || row.w !== a.w || row.h !== a.h) throw new Error(`the row did not change as planned (read back ${JSON.stringify(row)}): the row had changed since the dry run read it, or another live structure now overlaps the new footprint, so it was left alone (any missing tiles were charted); run the dry run again to see which`);
  const left = await Promise.all(cells(a.x, a.y, a.w, a.h).map(async ([cx, cy]) => (await run(`SELECT 1 AS ok FROM tiles WHERE game_id = ${q(p.game.id)} AND x = ${cx} AND y = ${cy} AND z = ${a.z}`)).length ? null : [cx, cy]));
  const holes = left.filter(Boolean);
  if (holes.length) throw new Error(`tiles still not charted after the write: ${holes.map(([x, y]) => `${x},${y}`).join("; ")}`);
  return row;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2), pos = [], o = {};
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (["--w", "--h", "--x", "--y", "--local", "--db", "--env", "--config"].includes(a)) o[a.slice(2)] = args[++i];
    else if (a === "--apply" || a === "--dry-run") o[a.slice(2)] = true;
    else if (a.startsWith("--")) { console.error(`unknown option ${a}`); process.exit(2); }
    else pos.push(a);
  }
  const [slug, idArg] = pos;
  if (!slug || !idArg || o.w === undefined || o.h === undefined) { console.error("usage: resize-structure.mjs <slug> <structure id> --w N --h N [--x X --y Y] [--apply] [--local DIR | --db NAME --env NAME --config FILE]"); process.exit(2); }
  try {
    const run = openDb({ local: o.local ?? null, db: o.db ?? "promptocracy", env: o.env ?? null, config: o.config ?? null });
    const p = await plan({ run, slug, id: int(idArg), w: int(o.w), h: int(o.h), x: o.x === undefined ? null : int(o.x), y: o.y === undefined ? null : int(o.y) });
    console.log(describe(p).join("\n"));
    if (p.conflicts.length) process.exit(1);
    if (o.apply && !o["dry-run"]) {
      const row = await apply(p, run);
      console.log(`\ndone: structure row ${p.before.id} reads back as ${row.w}x${row.h} at x=${row.x}, y=${row.y}; ${p.missing.length} tile(s) charted, every tile of the footprint is charted.`);
    } else console.log("\ndry run: nothing written. Run again with --apply to do it.");
  } catch (e) { console.error(`resize-structure: ${e.message}`); process.exit(1); }
}
