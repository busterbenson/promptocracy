// The Worker's side of the rule-module engine: which bundle a game runs on, the data hooks are given, and how
// what they answer is applied to D1. The pure parts (hook composition, effect validation) are in hooks.js.
//
// A game with a bundle (src/generated/games.ts, written at build time by scripts/bundle-games.mjs from the game's
// repo at its latest day-N tag) runs on that game's modules. Every other game (the demo, the tests) runs on the
// starter pack from templates/rules/.
import { GAMES, STARTER } from "../generated/games";
import { chartTile, loadTiles } from "../lib/board";
import { ticketNumberOf } from "../lib/catalog.js";
import { getSettings } from "../lib/settings.js";
import { GONE_REASON } from "../lib/votes.js";
import { parseBook } from "../lib/proposals.js";
import { ENACTED_TONIGHT_SQL, nightDecidedBinds, nightPending } from "../lib/carry.js";
import { Env, nowIso, who } from "../lib/util";
import { createBoard, runNight } from "./board-night.js";
import { healGain, maxHearts } from "./capabilities/heal.js";
import { eraEndedOf } from "./capabilities/era-ended.js";
import { eraOf } from "./capabilities/era.js";
import { finalGiven } from "./era-close.js";
import { NO_RULE_USES } from "./capabilities/item-use.js";
import { choosePlacements } from "./capabilities/placement.js";
import { endGameStatements } from "../lib/end";
import { grantStatements } from "../lib/items";
import { effectLabel, itemLabel, loadSpellbook } from "../lib/spellbook";
import { eatStatements, hurtStatements } from "../lib/creature-items";
import { parseLabel, tileLabel } from "../lib/geometry.js";
import { joinedDayOf } from "./capabilities/join-day.js";
import { APPLIED_EFFECTS, NO_RULE_GIVES, RuleError, assembleRules, makeContext, makeTiles, rngFor } from "./hooks.js";

export { RuleError, NO_RULE_GIVES };
type Bundle = { slug?: string; day?: number; sha?: string; rulesMd: string; settings: any; modules: any[]; ruleHistory?: { commits?: number; rules: Record<string, any[]> } };
type Refusal = { error: string; status: number; rule?: number };

const assembled = new WeakMap<Bundle, ReturnType<typeof assembleRules>>();

// The bundle a game runs on, and whether it is the game's own (bundled) or the starter pack.
/** @rule 101 */
export function bundleFor(game: { slug: string }): { bundle: Bundle; bundled: boolean } {
  const own = Object.hasOwn(GAMES, game.slug) ? (GAMES as Record<string, Bundle>)[game.slug] : null;
  return { bundle: own ?? (STARTER as Bundle), bundled: !!own };
}

// The settings a game plays by: its rules' settings.json when it has a bundle, else the ones stored on the game row. A rule
// that changes a setting changes settings.json (rule 109.2), so the day's board and checks must read the bundle, as the night
// does. (2026-11-26: Rickshaw's P1 set turn.move_distance to 2 and the board kept offering 1.)
/** @rule 101, 109.2 */
export function gameSettings(game: { slug: string; settings: string }) {
  const { bundle, bundled } = bundleFor(game);
  return getSettings(bundled ? bundle.settings : game.settings);
}

/** @rule 101 */
export function rulesFor(game: { slug: string }) {
  const { bundle } = bundleFor(game);
  let r = assembled.get(bundle);
  if (!r) {
    // The build already checked this; if it fails here anyway it is a RuleError like any other broken rule.
    try { r = assembleRules(bundle.modules, { label: bundle.slug ?? "starter" }); } catch (e: any) { throw new RuleError(0, "assemble", e); }
    assembled.set(bundle, r);
  }
  return r;
}

type PlayerRow = { id: string; color: string; score: number; x: number; y: number; z: number; hearts?: number; dead_day?: number | null; ghost_day?: number | null; joined_at?: string | null };
type DayStarts = { n: number; starts_at: string }[]; // the game's days, oldest first (rule 512.4; capability `join-day`)
type Held = Record<string, Record<string, number>>; // player id -> entry id -> how many (rule 704.1)
type Acquired = Record<string, Record<string, number[]>>; // player id -> entry id -> the day each held unit was acquired, oldest first (rule 704.1; capability `item-use`)
export { NO_RULE_USES };
/** A player's state (rule 603.1): living, dead, or a Ghost (603.3). @rule 603.1, 603.3 */
export const stateOf = (p: { dead_day?: number | null; ghost_day?: number | null }): "living" | "dead" | "ghost" => (p.dead_day == null ? "living" : p.ghost_day != null ? "ghost" : "dead");
/** @rule 102, 603.1 */
const playersOf = (rows: PlayerRow[], held: Held = {}, acquired: Acquired = {}, days?: DayStarts) => rows.map((p) => ({ ref: p.id, color: p.color, score: p.score, x: p.x, y: p.y, z: p.z, hearts: p.hearts ?? 3, state: stateOf(p), deadDay: p.dead_day ?? null, items: held[p.id] ?? {}, acquired: acquired[p.id] ?? {}, joinedDay: days ? joinedDayOf(p.joined_at, days) : null }));
const PLAYER_COLS = "id, color, score, x, y, z, hearts, dead_day, ghost_day, joined_at";

/** The game's days with their start times, oldest first (capability `join-day`). @rule 102.3 */
export async function loadDayStarts(env: Env, gameId: string): Promise<DayStarts> {
  return (await env.DB.prepare("SELECT n, starts_at FROM days WHERE game_id = ? ORDER BY n").bind(gameId).all()).results as DayStarts;
}

/** The items each player holds (rule 704.1). @rule 704.1 */
export async function loadHeld(env: Env, gameId: string): Promise<Held> {
  const held: Held = {};
  const rows = (await env.DB.prepare("SELECT player_id, entry_id, SUM(count) AS n FROM player_items WHERE game_id = ? AND count > 0 GROUP BY player_id, entry_id").bind(gameId).all()).results as any[];
  for (const r of rows) (held[r.player_id] ??= {})[r.entry_id] = r.n;
  return held;
}

/**
 * The day each unit a player holds was acquired, oldest first, one number per unit (rule 704.1; capability `item-use`), derived from the records that already exist (no table of its own): a
 * unit came by a give or a pass (an item_moves row, one unit, its day) or by a grant (its "got" History line, which carries the count and the day; item_moves has no count). Units leave the
 * oldest first (a give, a pass, a use, a take), so the units held now are the most recent ones that came in. A unit from before the first day is 0. `held` is what each player holds now,
 * so only they are derived (nothing held = no queries); it is loaded for EVERY game's context, never guarded by guessing from the rules' code whether a rule reads `acquired`: a rule may read it through a module-level
 * helper no exported function mentions, and a wrong guess hands that rule an empty map, a silent wrong answer (Codex P2, PR 244; the bundle keeps live modules, not their source text). The cost is two grouped queries. A count with fewer records than units (it should not happen) is padded with 0 at the front. @rule 704.1
 */
export async function loadAcquired(env: Env, gameId: string, held: Held): Promise<Acquired> {
  if (!Object.keys(held).length) return {};
  const [moves, grants] = await Promise.all([
    env.DB.prepare("SELECT player_id, entry_id, day, COUNT(*) AS n FROM item_moves WHERE game_id = ? AND kind IN ('give', 'move') GROUP BY player_id, entry_id, day").bind(gameId).all(),
    env.DB.prepare("SELECT player_id, json_extract(args, '$.entry') AS entry_id, day, SUM(json_extract(args, '$.count')) AS n FROM events WHERE game_id = ? AND kind = 'item_granted' AND player_id IS NOT NULL GROUP BY player_id, entry_id, day").bind(gameId).all(),
  ]);
  const came = new Map<string, Map<number, number>>();   // "player|entry" -> day -> units
  for (const r of [...(moves.results as any[]), ...(grants.results as any[])]) {
    if (!r.entry_id || !(held[r.player_id]?.[r.entry_id] > 0)) continue;
    const byDay = came.get(`${r.player_id}|${r.entry_id}`) ?? new Map<number, number>();
    byDay.set(r.day ?? 0, (byDay.get(r.day ?? 0) ?? 0) + Number(r.n ?? 0));
    came.set(`${r.player_id}|${r.entry_id}`, byDay);
  }
  const out: Acquired = {};
  for (const [pid, items] of Object.entries(held)) {
    for (const [entry, count] of Object.entries(items)) {
      const days: number[] = [];
      for (const d of [...(came.get(`${pid}|${entry}`) ?? new Map<number, number>()).entries()].sort((a, b) => a[0] - b[0])) for (let i = 0; i < d[1]; i++) days.push(d[0]);
      const mine = days.slice(Math.max(0, days.length - count));
      (out[pid] ??= {})[entry] = [...Array(count - mine.length).fill(0), ...mine];
    }
  }
  return out;
}

/** The once-grants already given, "<once id>|<player id>" (rule 704.1; capability `item-grants`): a grant with `once` is recorded in item_moves as `rule:<id>`. @rule 704.1 */
export async function loadOnceGrants(env: Env, gameId: string): Promise<string[]> {
  const rows = (await env.DB.prepare("SELECT grant_id, player_id FROM item_moves WHERE game_id = ? AND grant_id LIKE 'rule:%'").bind(gameId).all()).results as any[];
  return rows.map((r) => `${String(r.grant_id).slice(5)}|${r.player_id}`);
}

/** The items each creature on the board holds, by creature id (rule 704.1; capability `creature-items`). @rule 704.1 */
export async function loadCreatureHeld(env: Env, gameId: string): Promise<Record<number, Record<string, number>>> {
  const held: Record<number, Record<string, number>> = {};
  const rows = (await env.DB.prepare("SELECT creature_id, entry_id, SUM(count) AS n FROM creature_items WHERE game_id = ? AND count > 0 GROUP BY creature_id, entry_id").bind(gameId).all()).results as any[];
  for (const r of rows) (held[r.creature_id] ??= {})[r.entry_id] = r.n;
  return held;
}

type CreatureRow = { id: number; entry_id: string; x: number; y: number; z: number; hearts: number | null; rests_night: number | null };
/** The creatures on the board (not gone), in the order they appeared (rule 602). @rule 602.4 */
async function loadCreatures(env: Env, gameId: string) {
  return (await env.DB.prepare("SELECT id, entry_id, x, y, z, hearts, rests_night FROM creatures WHERE game_id = ? AND gone_day IS NULL ORDER BY id").bind(gameId).all()).results as CreatureRow[];
}
/** @rule 602.4 */
const creaturesOf = (rows: CreatureRow[], tonight: number | null, held: Record<number, Record<string, number>> = {}) => rows.map((c) => ({ id: c.id, entry: c.entry_id, x: c.x, y: c.y, z: c.z, hearts: c.hearts, resting: tonight !== null && c.rests_night === tonight, items: held[c.id] ?? {} }));
/** The game's catalog entries as the rules read them (rule 701): with the name and the commission that made it, so a rule can find an entry by either (rule 703.4). @rule 701.1, 703.4 */
function catalogOf(game: { slug: string }, requesters: Map<number, string> = new Map()) {
  const { bundle } = bundleFor(game);
  return ((bundle as any).catalog ?? []).map((e: any) => ({ id: e.id, kind: e.kind, name: e.name ?? null, madeBy: e.madeBy ?? null,
    requester: (ticketNumberOf(e.madeBy) !== null ? requesters.get(ticketNumberOf(e.madeBy)!) : null) ?? null, attrs: e.attrs ?? {}, day: e.day ?? null,
    drawings: Array.isArray(e.art?.saved) ? e.art.saved.length : 0 }));   // how many saved drawings it has (capability structures: place with a variant)
}
/**
 * The catalog with each entry's requester: the player (ref) whose commission made it, found from the ticket number in its madeBy, one SELECT. Never put in the bundle or
 * the public catalog: a player's id stays out of the game's repo (rule 703.4). @rule 703.4
 */
async function catalogWithRequesters(env: Env, game: { id: string; slug: string }) {
  const made = ((bundleFor(game).bundle as any).catalog ?? []).some((e: any) => e.madeBy);
  const rows = made ? ((await env.DB.prepare("SELECT number, player_id FROM tickets WHERE game_id = ?").bind(game.id).all()).results as { number: number; player_id: string }[]) : [];
  return catalogOf(game, new Map(rows.map((r) => [r.number, r.player_id])));
}

type StructureRow = { id: number; entry_id: string; x: number; y: number; z: number; w: number; h: number; variant: number | null };
/** The structures on the board (not gone), in the order they were placed (rule 701.5). @rule 701.5 */
async function loadStructures(env: Env, gameId: string) {
  return (await env.DB.prepare("SELECT id, entry_id, x, y, z, w, h, variant FROM structures WHERE game_id = ? AND gone_day IS NULL ORDER BY id").bind(gameId).all()).results as StructureRow[];
}
/** @rule 701.5 */
const structuresOf = (rows: StructureRow[]) => rows.map((r) => ({ id: r.id, entry: r.entry_id, x: r.x, y: r.y, z: r.z, w: r.w, h: r.h, variant: r.variant ?? null }));
/** The tiles pieces moved off today, in move order: [{x, y, z, player}] (rule 504.2; capability `departures`). Empty before day 1. @rule 504.2 */
export async function loadLeftToday(env: Env, gameId: string, day: number | null): Promise<{ x: number; y: number; z: number; player: string }[]> {
  if (day == null) return [];
  return ((await env.DB.prepare("SELECT x, y, z, player_id FROM tile_departures WHERE game_id = ? AND day = ? ORDER BY id").bind(gameId, day).all()).results as any[]).map((r) => ({ x: r.x, y: r.y, z: r.z, player: r.player_id }));
}
const visitUsers = new WeakMap<object, boolean>();
/** Whether any of the game's rule modules reads ctx.visitsTo: only then is History's move list read into the ctx (it scans the game's events), so a game that never counts visits pays nothing. @rule 504.2 */
export const usesVisits = (game: { slug: string }): boolean => {
  const { bundle } = bundleFor(game);
  let u = visitUsers.get(bundle);
  if (u === undefined) { u = ((bundle as any).modules ?? []).some((m: any) => Object.values(m ?? {}).some((f) => typeof f === "function" && String(f).includes("visitsTo"))); visitUsers.set(bundle, u); }
  return u;
};
/**
 * Every tile a player's piece moved onto by its own move, oldest first, across all days (capability `visits`, ctx.visitsTo): [{player, x, y, z, day}]. Read from History's own-move lines
 * (events kind 'piece_moved'), which every move has written since day 1, so it needs no migration and counts from the first move. A line written since the `walked` template carries the
 * destination in its args; an older line has only its sentence, "Ana (Teal) moved to 3N 2E.", read back with parseLabel. A piece a rule moved ("... was moved to ...", template 'moved') is
 * not a visit: neither pattern matches it. @rule 504.2
 */
export async function loadVisits(env: Env, gameId: string): Promise<{ player: string; x: number; y: number; z: number; day: number }[]> {
  const rows = (await env.DB.prepare("SELECT player_id, day, template, args, text FROM events WHERE game_id = ? AND kind = 'piece_moved' AND player_id IS NOT NULL AND day IS NOT NULL ORDER BY id").bind(gameId).all()).results as any[];
  const out: { player: string; x: number; y: number; z: number; day: number }[] = [];
  for (const r of rows) {
    let to: { x: number; y: number; z?: number } | null = null;
    if (r.template === "walked") { try { to = JSON.parse(r.args)?.to ?? null; } catch { to = null; } }
    else if (r.template == null) { const m = /\) moved to ([^.]+)\.$/.exec(String(r.text ?? "")); to = m ? parseLabel(m[1]) : null; }
    if (to && Number.isInteger(to.x) && Number.isInteger(to.y)) out.push({ player: r.player_id, x: to.x, y: to.y, z: to.z ?? 0, day: r.day });
  }
  return out;
}
/**
 * Where a player's piece stood just before the History line `beforeId`: the destination of their newest move line (own move, template 'walked'; a rule's move, template 'moved'; or an older
 * sentence read back with parseLabel) with a smaller id. null when History has none (never moved: the start tile is not in History), so a caller never guesses. @rule 504.2
 */
export async function positionBefore(env: Env, gameId: string, playerId: string, beforeId: number): Promise<{ x: number; y: number; z: number } | null> {
  const rows = (await env.DB.prepare("SELECT template, args, text FROM events WHERE game_id = ? AND kind = 'piece_moved' AND player_id = ? AND id < ? ORDER BY id DESC LIMIT 20").bind(gameId, playerId, beforeId).all()).results as any[];
  for (const r of rows) {
    let to: { x: number; y: number; z?: number } | null = null;
    if (r.template === "walked" || r.template === "moved") { try { to = JSON.parse(r.args)?.to ?? null; } catch { to = null; } }
    else if (r.template == null) { const m = /\) (?:was )?moved to ([^.]+)\.$/.exec(String(r.text ?? "")); to = m ? parseLabel(m[1]) : null; }
    if (to && Number.isInteger(to.x) && Number.isInteger(to.y)) return { x: to.x, y: to.y, z: to.z ?? 0 };
    return null;   // the newest move line could not be read: refuse rather than reach for an older one
  }
  return null;
}
/**
 * What every player did today, oldest first (capability `today`, ctx.today): gives of items to players (item_moves) and to creatures (creature_item_moves, with the creature's catalog entry,
 * kept in `creatures` after it leaves the board), the grants a rule made after an action (item_moves with no once-id and no rule), and the tiles pieces left (tile_departures). Gives to
 * players and to creatures are merged by time, then by id; and the strikes of the day, of players and of creatures (601.2), oldest first. Empty before day 1. @rule 504.2, 601.2, 704.1
 */
export async function loadToday(env: Env, gameId: string, day: number | null) {
  if (day == null) return { gives: [], pickups: [], moves: [], strikes: [] };
  const [pg, cg, pk, mv, sk] = await Promise.all([
    env.DB.prepare("SELECT id, created_at, from_player_id, player_id, entry_id FROM item_moves WHERE game_id = ? AND kind = 'give' AND day = ? ORDER BY id").bind(gameId, day).all(),
    env.DB.prepare("SELECT m.id, m.created_at, m.from_player_id, m.creature_id, m.entry_id, c.entry_id AS creature_entry FROM creature_item_moves m LEFT JOIN creatures c ON c.id = m.creature_id WHERE m.game_id = ? AND m.kind = 'give' AND m.day = ? ORDER BY m.id").bind(gameId, day).all(),
    env.DB.prepare("SELECT player_id, entry_id FROM item_moves WHERE game_id = ? AND kind = 'grant' AND day = ? AND grant_id IS NULL AND rule IS NULL ORDER BY id").bind(gameId, day).all(),
    env.DB.prepare("SELECT player_id, x, y, z FROM tile_departures WHERE game_id = ? AND day = ? ORDER BY id").bind(gameId, day).all(),
    // A strike is the History line its own batch wrote (rules 601.2, 601.3): the striker is the line's player, the target is in its args; a struck creature's catalog entry is read from `creatures`, which keeps the row after it leaves the board.
    env.DB.prepare(
      `SELECT e.kind, e.player_id, json_extract(e.args, '$.target') AS target, json_extract(e.args, '$.creature') AS creature, c.entry_id AS creature_entry
       FROM events e LEFT JOIN creatures c ON c.game_id = e.game_id AND c.id = json_extract(e.args, '$.creature')
       WHERE e.game_id = ? AND e.day = ? AND e.kind IN ('creature_struck', 'player_struck') AND e.player_id IS NOT NULL ORDER BY e.id`,
    ).bind(gameId, day).all(),
  ]);
  const gives = [
    ...(pg.results as any[]).map((r) => ({ at: r.created_at as string, id: r.id as number, k: 0, giver: r.from_player_id as string, entry: r.entry_id as string, to: { player: r.player_id as string } })),
    ...(cg.results as any[]).map((r) => ({ at: r.created_at as string, id: r.id as number, k: 1, giver: r.from_player_id as string, entry: r.entry_id as string, to: { creature: r.creature_id as number, entry: r.creature_entry as string } })),
  ].sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : a.k - b.k || a.id - b.id)).map(({ giver, entry, to }) => ({ giver, entry, to }));
  return {
    gives,
    pickups: (pk.results as any[]).map((r) => ({ player: r.player_id, entry: r.entry_id })),
    moves: (mv.results as any[]).map((r) => ({ player: r.player_id, from: { x: r.x, y: r.y, z: r.z } })),
    strikes: (sk.results as any[]).map((r) => ({ striker: r.player_id as string, to: r.kind === "player_struck" ? { player: r.target as string } : { creature: r.creature as number, entry: r.creature_entry as string } })),
  };
}
/** The modules ctx.mayBite asks (rule 602.5). @rule 602.5 */
const biteRulesOf = (game: { slug: string }) => bundleFor(game).bundle.modules;
// The acting player's turn today (rule 202.1: one turn a day each). `turn.moved` is whether they have moved in it; the
// legacy round/turn numbers stay in ctx for the modules written against them (the engine is additive only).
// `given` is what they gave today of items (rule 704.1).
type Today = { moved?: boolean; gave?: boolean; given?: { entry: string; to: string }[] } | null | undefined;
/** @rule 202.1, 202.2, 704.1 */
const turnOf = (game: any, today: Today) => ({ round: game.round, turn: game.turn, moved: !!today?.moved, gave: !!today?.gave, given: today?.given ?? [] });

/** The items `giver` gave today: [{entry, to}] (rule 704.1). The once-a-day state is these rows (item_moves) themselves. @rule 704.1 */
export async function loadGiven(env: Env, gameId: string, giverId: string, day: number | null): Promise<{ entry: string; to: string }[]> {
  if (day == null) return [];
  return ((await env.DB.prepare("SELECT entry_id, player_id FROM item_moves WHERE game_id = ? AND kind = 'give' AND from_player_id = ? AND day = ? ORDER BY id").bind(gameId, giverId, day).all()).results as any[]).map((r) => ({ entry: r.entry_id, to: r.player_id }));
}

/** The random source for one draw of a game's rules: the real one, or the test's pin (RNG_SEED, honoured only under DEV_MODE). @rule 101 */
const rngOf = (env: Env, game: any, what: string) => rngFor(env.DEV_MODE === "1" ? env.RNG_SEED : undefined, `${game.slug ?? game.id}:${what}`);

// A context with no board in it: enough for the questions the turn guard asks (may this player move at all?).
/** `me` is the acting player's row, so a rule can see their state (rule 603.1). @rule 202.2, 603.1 */
export function lightContext(game: any, today?: Today, me?: PlayerRow) {
  // The bundled catalog is in memory (no query), so the light context carries it: a rule that answers only while an entry exists (703.4, Rickshaw 207's
  // Notes, 507's stinky tiles) reads ctx.catalog here as on the board. Without it such a rule saw an empty catalog and refused every player (2026-12-02).
  return makeContext({ day: game.day || null, now: nowIso(), settings: gameSettings(game), turn: turnOf(game, today), players: me ? playersOf([me]) : [], catalog: catalogOf(game) });
}

/** The Era being played now as ctx.era carries it (capability era), or null before day 1: the open eras row and the player ref of the latest Champion. @rule 402.1 */
export async function loadEra(env: Env, gameId: string) {
  const row: any = await env.DB.prepare(
    `SELECT e.n, e.name, e.started_day, (SELECT c.champion_id FROM eras c WHERE c.game_id = e.game_id AND c.ended_day IS NOT NULL ORDER BY c.n DESC LIMIT 1) AS champion_id
     FROM eras e WHERE e.game_id = ? AND e.ended_day IS NULL`,
  ).bind(gameId).first();
  return eraOf(row, row?.champion_id);
}

// The full context for a move or a spawn: the settings, every piece and every charted tile.
/** @rule 501 */
export async function boardContext(env: Env, game: any, today?: Today, place?: { ref: string; x: number; y: number; z: number }) {
  const [tiles, pieces, creatures, structures, catalog, held, leftToday, creatureHeld, daily, book, visits, era] = await Promise.all([
    loadTiles(env, game.id),
    env.DB.prepare(`SELECT ${PLAYER_COLS} FROM players WHERE game_id = ?`).bind(game.id).all(),
    loadCreatures(env, game.id),
    loadStructures(env, game.id),
    catalogWithRequesters(env, game),
    loadHeld(env, game.id),
    loadLeftToday(env, game.id, game.day || null),
    loadCreatureHeld(env, game.id),
    loadToday(env, game.id, game.day || null),
    loadSpellbook(env, game.id, game.day || null, hasSpellbook(game)),
    usesVisits(game) ? loadVisits(env, game.id) : Promise.resolve([]),
    loadEra(env, game.id),
  ]);
  const acquired = await loadAcquired(env, game.id, held);
  const dayStarts = await loadDayStarts(env, game.id);
  return makeContext({
    day: game.day || null, now: nowIso(), settings: gameSettings(game), players: playersOf(place ? (pieces.results as PlayerRow[]).map((r) => (r.id === place.ref ? { ...r, x: place.x, y: place.y, z: place.z } : r)) : (pieces.results as PlayerRow[]), held, acquired, dayStarts), leftToday, today: daily, visits, era, ...book,
    creatures: creaturesOf(creatures, game.day || null, creatureHeld), structures: structuresOf(structures), catalog,
    tiles: makeTiles(tiles), turn: turnOf(game, today), rng: rngOf(env, game, "board"), biteRules: biteRulesOf(game),
  });
}

// Runs the game's actionAllowed hooks (a veto hook: any rule may refuse, the first in rule order wins). null, or the
// refusal the route sends. A rule that throws is answered as a 500 refusal, so every caller handles it the same way.
/** @rule 202.2, 504.2 */
export function checkAction(game: any, ctx: any, actor: { ref: string }, action: any): Refusal | null {
  try {
    const r = rulesFor(game).actionAllowed(ctx, actor, action);
    return r && { error: r.error, status: r.status, rule: r.rule };
  } catch (e) {
    if (!(e instanceof RuleError)) throw e;
    console.error(e.message);
    return { error: "A rule could not be checked. Try again later.", status: 500, rule: e.rule };
  }
}

// Runs the game's championChange hook: may the Champion draft their change ("change", rule 402.4) or name the Era ("name", rule
// 402.3)? null, or the refusal the route sends. A game whose rules have no module for it answers a refusal, so both powers go
// with the rule that carries them.
/** @rule 402.3, 402.4 */
export function checkChampionChange(game: any, ctx: any, champion: { ref: string }, power: "change" | "name" = "change"): Refusal | null {
  try {
    const r = rulesFor(game).championChange(ctx, champion, power);
    return r && { error: r.error, status: r.status, rule: r.rule };
  } catch (e) {
    if (!(e instanceof RuleError)) throw e;
    console.error(e.message);
    return { error: "A rule could not be checked. Try again later.", status: 500, rule: e.rule };
  }
}

// Does the game have giving of hearts at all (a module for the giveHeart hook, rule 603.4)? The day's answer offers it only then.
/** @rule 603.4 */
export const hasGiveHeart = (game: any): boolean => rulesFor(game).implementers("giveHeart").length > 0;

// May `giver` give the dead player `target` a heart (rule 603.4)? Every rule's actionAllowed may veto it, as any turn action; then the giveHeart
// hook, which is opt-in: a game whose rules have no module for it has no giving of hearts. null, or the refusal the route sends.
/** @rule 603.4 */
export function checkGiveHeart(game: any, ctx: any, giver: { ref: string }, target: string): Refusal | null {
  const vetoed = checkAction(game, ctx, giver, { kind: "give_heart", target });
  if (vetoed) return vetoed;
  try {
    const r = rulesFor(game).giveHeart(ctx, giver, target);
    return r && { error: r.error, status: r.status, rule: r.rule };
  } catch (e) {
    if (!(e instanceof RuleError)) throw e;
    console.error(e.message);
    return { error: "A rule could not be checked. Try again later.", status: 500, rule: e.rule };
  }
}

// Does the game have giving of items at all (a module for the giveItem hook, rule 704.1)? The day's answer offers it only then.
/** @rule 704.1 */
export const hasGiveItem = (game: any): boolean => rulesFor(game).implementers("giveItem").length > 0;

// Does the game have giving to creatures at all (a module for the giveCreature hook, rule 704.1)? The day's answer offers it only then.
/** @rule 704.1 */
export const hasGiveCreature = (game: any): boolean => rulesFor(game).implementers("giveCreature").length > 0;

/** The catalog's items (rule 704.1: what can be given). @rule 704.1, 701.1 */
export const itemEntriesOf = (game: any): { id: string; name: string | null; attrs: Record<string, unknown> }[] =>
  catalogOf(game).filter((e: any) => e.kind === "item");

// May `giver` give `target` the item `entry` (rule 704.1)? Every rule's actionAllowed may veto it, as any turn action; then the giveItem hook, which is
// opt-in and needs one rule that allows it (an item no rule is about can't be given). {ok, rule}: the rule that allowed it, or the refusal the route sends.
/** @rule 704.1 */
export function checkGiveItem(game: any, ctx: any, giver: { ref: string }, target: string, entry: string): { ok: true; rule: number } | Refusal {
  const vetoed = checkAction(game, ctx, giver, { kind: "give_item", target, entry });
  if (vetoed) return vetoed;
  try {
    const r = rulesFor(game).giveItem(ctx, giver, target, entry);
    return r.ok ? { ok: true, rule: r.rule } : { error: r.error, status: r.status, rule: r.rule };
  } catch (e) {
    if (!(e instanceof RuleError)) throw e;
    console.error(e.message);
    return { error: "A rule could not be checked. Try again later.", status: 500, rule: e.rule };
  }
}

// May `giver` give the creature (its id) the item `entry` (rule 704.1)? Every rule's actionAllowed may veto it, as any action; then the giveCreature hook, which is opt-in and needs one rule
// that allows it. {ok, rule}: the rule that allowed it, or the refusal the route sends.
/** @rule 704.1 */
export function checkGiveCreature(game: any, ctx: any, giver: { ref: string }, creature: number, entry: string): { ok: true; rule: number } | Refusal {
  const vetoed = checkAction(game, ctx, giver, { kind: "give_creature", creature, entry });
  if (vetoed) return vetoed;
  try {
    const r = rulesFor(game).giveCreature(ctx, giver, creature, entry);
    return r.ok ? { ok: true, rule: r.rule } : { error: r.error, status: r.status, rule: r.rule };
  } catch (e) {
    if (!(e instanceof RuleError)) throw e;
    console.error(e.message);
    return { error: "A rule could not be checked. Try again later.", status: 500, rule: e.rule };
  }
}

// Does the game have striking at all (a module for the strikeCreature hook, rule 601.3)? The day's answer offers it only then.
/** @rule 601.3 */
export const hasStrike = (game: any): boolean => rulesFor(game).implementers("strikeCreature").length > 0;

// May `striker` strike the creature (its id) (rules 601.2, 601.3; capability `creature-strike`)? Every rule's actionAllowed may veto it, as any action; then the strikeCreature hook, which is opt-in and default
// deny: it needs one rule that allows it, so a game with no rule for strikes refuses every strike. {ok, rule}: the rule that allowed it, or the refusal the route sends.
/** @rule 601.3 */
export function checkStrikeCreature(game: any, ctx: any, striker: { ref: string }, creature: number): { ok: true; rule: number } | Refusal {
  const vetoed = checkAction(game, ctx, striker, { kind: "strike", creature });
  if (vetoed) return vetoed;
  try {
    const r = rulesFor(game).strikeCreature(ctx, striker, creature);
    return r.ok ? { ok: true, rule: r.rule } : { error: r.error, status: r.status, rule: r.rule };
  } catch (e) {
    if (!(e instanceof RuleError)) throw e;
    console.error(e.message);
    return { error: "A rule could not be checked. Try again later.", status: 500, rule: e.rule };
  }
}

// Does the game have striking of players at all (a module for the strikePlayer hook, rule 601.2)? The day's answer offers it only then.
/** @rule 601.2 */
export const hasStrikePlayer = (game: any): boolean => rulesFor(game).implementers("strikePlayer").length > 0;

// May `striker` strike the player `target` (a ref) (rules 601.2, 603.1; capability `player-strike`)? Every rule's actionAllowed may veto it, as any action; then the strikePlayer hook, which is opt-in and
// default deny: it needs one rule that allows it, so a game with no rule for it refuses every strike of a player. {ok, rule}: the rule that allowed it, or the refusal the route sends.
/** @rule 601.2 */
export function checkStrikePlayer(game: any, ctx: any, striker: { ref: string }, target: string): { ok: true; rule: number } | Refusal {
  const vetoed = checkAction(game, ctx, striker, { kind: "strike_player", target });
  if (vetoed) return vetoed;
  try {
    const r = rulesFor(game).strikePlayer(ctx, striker, target);
    return r.ok ? { ok: true, rule: r.rule } : { error: r.error, status: r.status, rule: r.rule };
  } catch (e) {
    if (!(e instanceof RuleError)) throw e;
    console.error(e.message);
    return { error: "A rule could not be checked. Try again later.", status: 500, rule: e.rule };
  }
}

// Does the game have acting on structures at all (a module for the structureAction hook, rule 701.5)? The day's answer offers it only then.
/** @rule 701.5 */
export const hasStructureAction = (game: any): boolean => rulesFor(game).implementers("structureAction").length > 0;

// May `actor` do `verb` to the structure `structure` (an id of ctx.structures) (rule 701.5; capability `structure-action`)? Every rule's actionAllowed may veto it, as any action; then the structureAction hook,
// which is opt-in and default deny: it needs one rule that allows it, so a game with no rule for it refuses every action on a structure. {ok, rule}: the rule that allowed it, or the refusal the route sends.
/** @rule 701.5 */
export function checkStructureAction(game: any, ctx: any, actor: { ref: string }, structure: number, verb: string): { ok: true; rule: number } | Refusal {
  const vetoed = checkAction(game, ctx, actor, { kind: "structure_action", structure, verb });
  if (vetoed) return vetoed;
  try {
    const r = rulesFor(game).structureAction(ctx, actor, structure, verb);
    return r.ok ? { ok: true, rule: r.rule } : { error: r.error, status: r.status, rule: r.rule };
  } catch (e) {
    if (!(e instanceof RuleError)) throw e;
    console.error(e.message);
    return { error: "A rule could not be checked. Try again later.", status: 500, rule: e.rule };
  }
}

/** The verbs the structure `structure` offers (rule 701.5; the optional structureVerbs hook), [] when none; a rule that throws offers none and is logged, so the page still loads. @rule 701.5 */
export function structureVerbsOf(game: any, ctx: any, structure: number): string[] {
  try { return rulesFor(game).structureVerbs(ctx, structure); } catch (e) {
    if (!(e instanceof RuleError)) throw e;
    console.error(e.message);
    return [];
  }
}

// Does the game have using of items at all (a module for the useItem hook, rule 704.1; capability `item-use`)? The day's answer offers it only then.
/** @rule 704.1 */
export const hasUseItem = (game: any): boolean => rulesFor(game).implementers("useItem").length > 0;

// May `user` use up one `entry` (rule 704.1; capability `item-use`)? Every rule's actionAllowed may veto it, as any action; then the useItem hook, which is opt-in and default deny: it needs one rule that
// allows it, so a game with no rule for using items refuses every use. {ok, rule}: the rule that allowed it, or the refusal the route sends.
/** @rule 704.1 */
export function checkUseItem(game: any, ctx: any, user: { ref: string }, entry: string): { ok: true; rule: number } | Refusal {
  const vetoed = checkAction(game, ctx, user, { kind: "use_item", entry });
  if (vetoed) return vetoed;
  try {
    const r = rulesFor(game).useItem(ctx, user, entry);
    return r.ok ? { ok: true, rule: r.rule } : { error: r.error, status: r.status, rule: r.rule };
  } catch (e) {
    if (!(e instanceof RuleError)) throw e;
    console.error(e.message);
    return { error: "A rule could not be checked. Try again later.", status: 500, rule: e.rule };
  }
}

// Does the game have notes at all (a module for the postNote hook, rule 805.1)? The Notes page, its routes and the AI clients' tools exist only then.
/** @rule 805.1 */
export const hasNotes = (game: any): boolean => rulesFor(game).implementers("postNote").length > 0;

// May `poster` leave this note or comment (rule 805.1)? Only the postNote hook is asked: a post is not a turn action (as a ticket post is not), so a rule's actionAllowed, such as a dead
// player's refusal, does not stop it. {ok, rule}: the rule that allowed it, or the refusal the route sends.
/** @rule 805.1 */
export function checkPostNote(game: any, ctx: any, poster: { ref: string }, post: { kind: "note" } | { kind: "comment"; note: number; to: string }): { ok: true; rule: number } | Refusal {
  try {
    const r = rulesFor(game).postNote(ctx, poster, post);
    return r.ok ? { ok: true, rule: r.rule } : { error: r.error, status: r.status, rule: r.rule };
  } catch (e) {
    if (!(e instanceof RuleError)) throw e;
    console.error(e.message);
    return { error: "A rule could not be checked. Try again later.", status: 500, rule: e.rule };
  }
}

// May `namer` name the item `entry` (rule 704.1; capability item-names)? Only the nameItem hook is asked: naming is not a turn action. {ok, rule}, or the refusal the route sends.
/** @rule 704.1 */
export function checkNameItem(game: any, ctx: any, namer: { ref: string }, entry: string): { ok: true; rule: number } | Refusal {
  try {
    const r = rulesFor(game).nameItem(ctx, namer, entry);
    return r.ok ? { ok: true, rule: r.rule } : { error: r.error, status: r.status, rule: r.rule };
  } catch (e) {
    if (!(e instanceof RuleError)) throw e;
    console.error(e.message);
    return { error: "A rule could not be checked. Try again later.", status: 500, rule: e.rule };
  }
}
/** Whether the game has naming of items at all (a module for the nameItem hook). @rule 704.1 */
export const hasNameItem = (game: any): boolean => rulesFor(game).implementers("nameItem").length > 0;

// May `writer` write a spell on the item `entry` (rule 704.1; capability item-spells)? Only the writeSpell hook is asked: writing is not a turn action. {ok, rule}, or the refusal the route sends.
/** @rule 704.1 */
export function checkWriteSpell(game: any, ctx: any, writer: { ref: string }, entry: string): { ok: true; rule: number } | Refusal {
  try {
    const r = rulesFor(game).writeSpell(ctx, writer, entry);
    return r.ok ? { ok: true, rule: r.rule } : { error: r.error, status: r.status, rule: r.rule };
  } catch (e) {
    if (!(e instanceof RuleError)) throw e;
    console.error(e.message);
    return { error: "A rule could not be checked. Try again later.", status: 500, rule: e.rule };
  }
}
/** Whether the game has naming or spells at all (a module for nameItem or writeSpell): only then are the Spellbook's facts read. @rule 704.1 */
export const hasSpellbook = (game: any): boolean => hasNameItem(game) || rulesFor(game).implementers("writeSpell").length > 0;
/** Whether the game has spells at all (a module for the writeSpell hook). @rule 704.1 */
export const hasWriteSpell = (game: any): boolean => rulesFor(game).implementers("writeSpell").length > 0;

/**
 * A structure leaves the board in an action's batch (rule 701.5; capability `structures`): one History line and `gone_day` set. The line is written first and is the guard: its text is NULL
 * (a NOT NULL violation that rolls the whole batch back, as a move's guard does) unless the structure is still on the board, so two actions racing for one structure cannot both take it,
 * and a grant the rule returns with the remove is never given twice. @rule 701.5
 */
export function removeStatements(env: Env, game: any, st: { id: number; entry: string; x: number; y: number; z: number }, o: { now?: string } = {}) {
  const now = o.now ?? nowIso();
  const name = catalogOf(game).find((e: any) => e.id === st.entry)?.name ?? st.entry;
  const day = game.day || 0;
  return [
    env.DB.prepare(
      `INSERT INTO events (game_id, kind, text, created_at, day, phase, template, args)
       SELECT g.id, 'structure_removed', CASE WHEN EXISTS (SELECT 1 FROM structures s WHERE s.game_id = g.id AND s.id = ? AND s.gone_day IS NULL) THEN ? ELSE NULL END, ?, ?, ${game.day ? "'day'" : "NULL"}, 'removed', json_object('entry', ?, 'structure', ?)
       FROM games g WHERE g.id = ?`,
    ).bind(st.id, `${name} on ${tileLabel(st.x, st.y, st.z)} is gone.`, now, game.day || null, st.entry, st.id, game.id),
    env.DB.prepare("UPDATE structures SET gone_day = ? WHERE game_id = ? AND id = ? AND gone_day IS NULL").bind(day, game.id, st.id),
  ];
}

/**
 * A living player gets `gain` hearts back in an action's batch (rule 601.4; capability `heal`): one History line and the new total. The line is written first and is the guard: its text is NULL
 * (a NOT NULL violation that rolls the whole batch back, as a move's guard does) unless the player still has exactly `from` hearts and is not dead, so a heal never lands on a board
 * that changed under it. @rule 601.1
 */
export function healStatements(env: Env, game: any, playerId: string, gain: number, from: number, o: { now?: string } = {}) {
  const now = o.now ?? nowIso();
  return [
    env.DB.prepare(
      `INSERT INTO events (game_id, kind, text, created_at, day, phase, template, args, player_id)
       SELECT p.game_id, 'healed', CASE WHEN p.hearts = ? AND p.dead_day IS NULL THEN p.display_name || ? ELSE NULL END, ?, ?, ${game.day ? "'day'" : "NULL"}, 'healed', json_object('hearts', ?, 'left', ?), p.id
       FROM players p WHERE p.game_id = ? AND p.id = ?`,
    ).bind(from, gain === 1 ? " got 1 heart back." : ` got ${gain} hearts back.`, now, game.day || null, gain, from + gain, game.id, playerId),
    env.DB.prepare("UPDATE players SET hearts = ? WHERE game_id = ? AND id = ? AND hearts = ?").bind(from + gain, game.id, playerId, from),
  ];
}

/**
 * A living player loses `lost` hearts in an action's batch (rules 601.2, 603.1; capability `player-strike`): their hearts go from `from` to `left` (never below 0), History says "Ben lost 1 heart and has 2 left."
 * and, at 0, the player is dead as the night's bite leaves them (`dead_day` = the game's day, "Ben died."). The first line is the guard, as healStatements': its text is NULL (a NOT NULL violation that rolls
 * the whole batch back) unless the player still has exactly `from` hearts and is not dead, so a hurt never lands on a board that changed under it. @rule 601.2, 603.1
 */
export function hurtPlayerStatements(env: Env, game: any, playerId: string, lost: number, from: number, o: { now?: string } = {}) {
  const now = o.now ?? nowIso(), left = Math.max(0, from - lost), day = game.day || null, phase = day ? "'day'" : "NULL";
  const out = [
    env.DB.prepare(
      `INSERT INTO events (game_id, kind, text, created_at, day, phase, template, args, player_id)
       SELECT p.game_id, 'player_hurt', CASE WHEN p.hearts = ? AND p.dead_day IS NULL THEN p.display_name || ? ELSE NULL END, ?, ?, ${phase}, 'playerHurt', json_object('hearts', ?, 'left', ?), p.id
       FROM players p WHERE p.game_id = ? AND p.id = ?`,
    ).bind(from, ` lost ${lost} heart${lost === 1 ? "" : "s"} and has ${left} left.`, now, day, lost, left, game.id, playerId),
    env.DB.prepare("UPDATE players SET hearts = ? WHERE game_id = ? AND id = ? AND hearts = ?").bind(left, game.id, playerId, from),
  ];
  if (left === 0) {
    out.push(env.DB.prepare("UPDATE players SET dead_day = ? WHERE game_id = ? AND id = ? AND dead_day IS NULL").bind(day, game.id, playerId));
    out.push(env.DB.prepare(
      `INSERT INTO events (game_id, kind, text, created_at, day, phase, template, args, player_id)
       SELECT p.game_id, 'died', p.display_name || ' died.', ?, ?, ${phase}, 'died', '{}', p.id FROM players p WHERE p.game_id = ? AND p.id = ?`,
    ).bind(now, day, game.id, playerId));
  }
  return out;
}

/**
 * A card shown to ONE player (rules 616.1, 701.1; capability `private-card`): one row in `notifications` for that player, kind 'card', its body the entry's name and the rule's words. Nothing goes to
 * `events`, so History and the public log say nothing: no words, no tile, no recipient. It is read only through the player's own session (src/routes/api-notifications.ts). In an action's batch
 * it rolls back with the action; at night it is guarded like every night statement. @rule 701.1
 */
export function cardStatements(env: Env, game: any, playerId: string, entryName: string, text: string, o: { now?: string; night?: { open: string; ob: any[] } } = {}) {
  const now = o.now ?? nowIso();
  const body = `${entryName}\n${text}`;
  if (o.night) {
    return [env.DB.prepare(`INSERT INTO notifications (id, game_id, player_id, kind, body, link, created_at) SELECT ?, ?, ?, 'card', ?, ?, ? WHERE ${o.night.open}`)
      .bind(crypto.randomUUID(), game.id, playerId, body, `/${game.slug}/`, now, ...o.night.ob)];
  }
  return [env.DB.prepare("INSERT INTO notifications (id, game_id, player_id, kind, body, link, created_at) VALUES (?, ?, ?, 'card', ?, ?, ?)")
    .bind(crypto.randomUUID(), game.id, playerId, body, `/${game.slug}/`, now)];
}

/**
 * The night owes the day it opens a newsletter (rule 106.1; capability `newsletter`): ONE row in `newsletters`, status 'owed', for day n + 1 (`day` is the day the night opens), carrying the masthead (the catalog entry's name) and
 * the rule that asked. INSERT OR IGNORE on the (game, day) key, guarded like every night statement, so a retried or held night owes it once. Nothing goes to `events`: the site writes the issue after the day has opened
 * (src/lib/newsletter.ts), never inside the night. @rule 106.1
 */
export function newsletterStatements(env: Env, game: any, day: number, masthead: string, rule: number | null, o: { now?: string; night: { open: string; ob: any[] } }) {
  const now = o.now ?? nowIso();
  return [env.DB.prepare(`INSERT OR IGNORE INTO newsletters (game_id, day, entry, rule, status, created_at) SELECT ?, ?, ?, ?, 'owed', ? WHERE ${o.night.open}`)
    .bind(game.id, day, masthead, rule, now, ...o.night.ob)];
}

/** Points a rule gives a player in an action's batch (rule 401, 609.2): the score goes up and History says "+3: <reason>". The action's own guards hold it. @rule 401 */
export function pointsStatements(env: Env, game: any, playerId: string, delta: number, reason: string, o: { now?: string } = {}) {
  const now = o.now ?? nowIso();
  return [
    env.DB.prepare("UPDATE players SET score = score + ? WHERE game_id = ? AND id = ?").bind(delta, game.id, playerId),
    env.DB.prepare(
      `INSERT INTO events (game_id, kind, text, created_at, day, phase, template, args, player_id)
       SELECT p.game_id, 'points', ?, ?, ?, ${game.day ? "'day'" : "NULL"}, 'points', json_object('delta', ?), p.id FROM players p WHERE p.game_id = ? AND p.id = ?`,
    ).bind(`${delta > 0 ? "+" : ""}${delta}: ${reason}`, now, game.day || null, delta, game.id, playerId),
  ];
}

// Runs the game's afterAction hooks and turns the effects into D1 statements for the action's own batch.
/** @rule 504, 701.1, 704.1 */
export function afterActionStatements(env: Env, game: any, ctx: any, actor: { ref: string }, action: any, now = nowIso(), effectsOf?: any[]) {
  const stmts: any[] = [];
  const tileEntries = new Set<string>(catalogOf(game).filter((e: any) => e.kind === "tile").map((e: any) => e.id));
  // What the action's own effects have already taken from a creature in this list (an eat) and its hearts after each hurt (rules 601.3, 704.1): the holdings and hearts the effects see are the ctx's plus the give
  // the same batch makes, less what an earlier effect in the list took, so two eats of one Flower are refused; a hurt of a creature an earlier hurt in the list already killed is skipped (no second "died" line).
  const ate = new Map<string, number>(), hearts = new Map<number, number | null>(), removedNow = new Set<number>(), healed = new Map<string, number>(), hurtNow = new Map<string, number>();
  const creatureCatalog = catalogOf(game);
  // The tiles this action's chart effects name: where each one's statement sits in `stmts` and the chart that decides it so far (the later rule's, see the chart branch below).
  const charted = new Map<string, { at: number; t: any }>();
  // `effectsOf`: effects the caller already evaluated (a replay shows the operator the very list it then applies; a rule that draws from ctx.rng must not be asked twice)
  for (const e of effectsOf ?? rulesFor(game).afterAction(ctx, actor, action)) {
    if (!APPLIED_EFFECTS.includes(e.type)) throw new RuleError(0, "afterAction", new Error(`the ${e.type} effect is not applied yet`));
    if (e.type === "eat" || e.type === "hurt") {
      // An eat is offered only after the give that put the item in the creature's mouth, and only for that creature: only the give's own batch guards a creature's holdings (src/routes/api-give-creature.ts).
      // A hurt is offered after ANY action and for any creature on the board (Buster, 2026-12-08: a move that completes a flank kills a 1-heart creature). What the old limit protected was the batch's guard:
      // a strike's and a give's first statement checks the hearts of the ONE creature the action names, so a hurt of it can't land on a board that changed. Any other hurt carries its own guard (hurtStatements
      // guardFrom: the History line is NULL, and the batch rolls back with a 409, unless the creature still has the hearts the rules saw), so it can't race either.
      if (e.type === "eat") {
        if (action?.kind !== "give_creature") throw new RuleError(0, "afterAction", new Error(`the eat effect can be returned only after give_creature, not after ${action?.kind}`));
        if (e.creature !== action.creature) throw new RuleError(0, "afterAction", new Error(`the eat effect can name only the creature that was given the item (${action.creature}), not creature ${e.creature}`));
      }
      // The effect names a creature on the board (rule 704.1): the rule picked it from ctx, so a mismatch is the rule's bug.
      const c = (ctx.creatures ?? []).find((k: any) => k.id === e.creature);
      if (!c) throw new RuleError(0, "afterAction", new Error(`${e.type} names creature ${e.creature}, which is not on the board`));
      const creature = { id: c.id, name: creatureCatalog.find((k: any) => k.id === c.entry)?.name ?? c.entry };
      if (e.type === "eat") {
        const item = itemEntriesOf(game).find((i) => i.id === e.entry);
        if (!item) throw new RuleError(0, "afterAction", new Error(`eat names ${e.entry}, which is not an item entry of the catalog`));
        const key = `${c.id}|${item.id}`;
        const holds = (c.items?.[item.id] ?? 0) + (action?.kind === "give_creature" && action.creature === c.id && action.entry === item.id ? 1 : 0) - (ate.get(key) ?? 0);
        if (holds < 1) throw new RuleError(0, "afterAction", new Error(`eat names ${item.id}, which creature ${c.id} does not hold`));
        ate.set(key, (ate.get(key) ?? 0) + 1);
        stmts.push(...eatStatements(env, game, creature, item, { now }));
      } else {
        const now0 = hearts.has(c.id) ? hearts.get(c.id) : c.hearts;
        if (now0 === null || now0 === undefined) continue;   // a creature with no hearts can't lose any (601.2): no change and no line, as the night's bite
        if (now0 === 0) continue;   // it already died earlier in this action's list: nothing left to take, and no second "died" line
        const left = Math.max(0, now0 - e.hearts);
        hearts.set(c.id, left);
        const own = (action?.kind === "strike" || action?.kind === "give_creature") && e.creature === action.creature;   // the one creature the action's own batch guards
        stmts.push(...hurtStatements(env, game, creature, Math.min(e.hearts, now0), left, own ? { now } : { now, guardFrom: now0 }));
      }
      continue;
    }
    if (e.type === "heal") {
      // A living player gets hearts back (rule 601.4): the rule picked the player from ctx, so a player who is not in the game is the rule's bug. A heal that changes nothing (full hearts, not
      // living) writes nothing; two heals in one action build on each other.
      const p = (ctx.players ?? []).find((o: any) => o.ref === e.player);
      if (!p) throw new RuleError(0, "afterAction", new Error(`heal names ${e.player}, who is not a player of the game`));
      const from = healed.has(p.ref) ? healed.get(p.ref)! : p.hearts;
      const gain = healGain(from, e.hearts, maxHearts(ctx.settings), p.state);
      if (gain > 0) { healed.set(p.ref, from + gain); stmts.push(...healStatements(env, game, p.ref, gain, from, { now })); }
      continue;
    }
    if (e.type === "hurtPlayer") {
      // A struck player loses hearts (rules 601.2, 603.1): only after a strike_player, and only the player that was struck, because only that one is guarded by the strike's own batch (src/routes/api-strike-player.ts).
      // The rule picked the player from ctx, so a mismatch is the rule's bug. A player who is not living loses nothing (no line); two hurts in one action build on each other and stop at 0.
      if (action?.kind !== "strike_player") throw new RuleError(0, "afterAction", new Error(`the hurtPlayer effect can be returned only after strike_player, not after ${action?.kind}`));
      if (e.player !== action.target) throw new RuleError(0, "afterAction", new Error(`the hurtPlayer effect can name only the player that was struck (${action.target}), not ${e.player}`));
      const p = (ctx.players ?? []).find((o: any) => o.ref === e.player);
      if (!p) throw new RuleError(0, "afterAction", new Error(`hurtPlayer names ${e.player}, who is not a player of the game`));
      const from = hurtNow.has(p.ref) ? hurtNow.get(p.ref)! : p.hearts;
      if (p.state !== "living" || from <= 0) continue;
      const lost = Math.min(e.hearts, from);
      hurtNow.set(p.ref, from - lost);
      stmts.push(...hurtPlayerStatements(env, game, p.ref, lost, from, { now }));
      continue;
    }
    if (e.type === "showCard") {
      // A card for one player (rule 701.1): the rule picked the player from ctx and the entry from ctx.catalog, so a mismatch is the rule's bug (never dropped).
      if (!(ctx.players ?? []).some((o: any) => o.ref === e.player)) throw new RuleError(0, "afterAction", new Error(`showCard names ${e.player}, who is not a player of the game`));
      const entry = creatureCatalog.find((k: any) => k.id === e.entry);
      if (!entry) throw new RuleError(0, "afterAction", new Error(`showCard names ${e.entry}, which is not an entry of the catalog`));
      stmts.push(...cardStatements(env, game, e.player, entry.name ?? entry.id, e.text, { now }));
      continue;
    }
    if (e.type === "points") {
      if (!(ctx.players ?? []).some((o: any) => o.ref === e.player)) throw new RuleError(0, "afterAction", new Error(`points names ${e.player}, who is not a player of the game`));
      stmts.push(...pointsStatements(env, game, e.player, e.delta, e.reason, { now }));
      continue;
    }
    if (e.type === "remove") {
      // A structure leaves the board (rule 701.5): the rule picked it from ctx.structures, so a mismatch is the rule's bug. Each structure once per action.
      const st = (ctx.structures ?? []).find((o: any) => o.id === e.target.structure);
      if (!st) throw new RuleError(0, "afterAction", new Error(`remove names structure ${e.target.structure}, which is not on the board`));
      if (removedNow.has(st.id)) throw new RuleError(0, "afterAction", new Error(`remove names structure ${st.id} twice`));
      removedNow.add(st.id);
      stmts.push(...removeStatements(env, game, st, { now }));
      continue;
    }
    if (e.type === "grant") {
      // A grant names a player of the game and an item entry of the catalog (rule 704.1): the rule picked both from ctx, so a mismatch is the rule's bug.
      const item = itemEntriesOf(game).find((i) => i.id === e.entry);
      if (!item) throw new RuleError(0, "afterAction", new Error(`grant names ${e.entry}, which is not an item entry of the catalog`));
      if (!ctx.players.some((p: any) => p.ref === e.player)) throw new RuleError(0, "afterAction", new Error(`grant names ${e.player}, who is not a player of the game`));
      // A once-grant is skipped for a player who already has it, by the statements' own guard (rule 704.1).
      stmts.push(...grantStatements(env, game, e.player, item, e.count, e.once ? { now, grantId: `rule:${e.once}`, skipIfGiven: true } : { now }));
      continue;
    }
    for (const t of e.tiles) {
      // A tile entry must be one of the catalog's tile entries (rule 701.1): the rule picked it from ctx.catalog, so a mismatch is the rule's bug.
      if (t.entry != null && !tileEntries.has(t.entry)) throw new RuleError(0, "afterAction", new Error(`chart names ${t.entry}, which is not a tile entry of the catalog`));
      // Several rules may chart the same tile in ONE action (504.3 picks it, a later rule adjusts the pick, 522, 524): the effects arrive in rule order, and the LATER chart decides the tile before anything is written. A chart
      // decides only what it names: one that names an entry replaces the earlier pick WHOLE (entry and hills; no hills clears the earlier ones), one that names only hills replaces the hills and keeps the entry, a bare "chart
      // this tile" decides nothing. The statement stays where the tile was first charted; only what it writes changes.
      // A tile charted before this action is never charted again either way: the insert itself ignores it (chartTile), which is why the merge happens here and the SQL is not a REPLACE.
      const key = `${t.x},${t.y},${t.z ?? 0}`, seen = charted.get(key);
      if (!seen) { charted.set(key, { at: stmts.length, t }); stmts.push(null); }
      else if (t.entry != null) seen.t = t;
      else if (t.hills != null) seen.t = { ...seen.t, hills: t.hills };
    }
  }
  for (const { at, t } of charted.values()) stmts[at] = chartTile(env, game.id, t.x, t.y, t.z, now, t.entry ?? null, t.hills ?? null);
  return stmts;
}

/**
 * The statements for what the game's onJoin rules give a player who has just joined (rule 704.1; capability `item-grants`): the grants, written in ONE batch by the caller after the
 * join's own History line. `ctx` is the board with the joiner on it. A once-grant the player already has is skipped by the statements' guard. A bad grant (an unknown item, a player
 * who is not in the game) is the rule's error, thrown for the caller to log: a join is never undone by it.
 * @rule 704.1
 */
export function joinStatements(env: Env, game: any, ctx: any, playerId: string, now = nowIso()) {
  const stmts: any[] = [];
  for (const e of rulesFor(game).onJoin(ctx, { ref: playerId })) {
    const item = itemEntriesOf(game).find((i) => i.id === e.entry);
    if (!item) throw new RuleError(e.rule ?? 0, "onJoin", new Error(`grant names ${e.entry}, which is not an item entry of the catalog`));
    if (!ctx.players.some((p: any) => p.ref === e.player)) throw new RuleError(e.rule ?? 0, "onJoin", new Error(`grant names ${e.player}, who is not a player of the game`));
    stmts.push(...grantStatements(env, game, e.player, item, e.count, { now, rule: e.rule, grantId: e.once ? `rule:${e.once}` : null, skipIfGiven: !!e.once }));
  }
  return stmts;
}

// Where a new piece starts, by the game's spawn rule (null: no room). Also returns how many pieces already stand on
// the tile, so the insert can refuse if the board changed under the choice.
/** @rule 505 */
export async function chooseSpawn(env: Env, game: any) {
  const ctx = await boardContext(env, game);
  const candidates = ctx.tiles.list().filter((t: any) => t.z === 0);
  const tile = rulesFor(game).spawnTile(ctx, candidates);
  if (!tile) return null;
  return { tile, occupants: ctx.players.filter((p: any) => p.x === tile.x && p.y === tile.y && p.z === tile.z).length };
}

// ---- the night (rules 107.2, 401, 402) -----------------------------------------------------------------------------
// The players as the night's hooks see them (scores included).
/** @rule 401, 402 */
async function nightContext(env: Env, game: any, nowMs: number) {
  const pieces = await env.DB.prepare(`SELECT ${PLAYER_COLS} FROM players WHERE game_id = ?`).bind(game.id).all();
  const held = await loadHeld(env, game.id);
  return makeContext({ day: game.day || null, now: nowIso(nowMs), settings: gameSettings(game), players: playersOf(pieces.results as PlayerRow[], held, await loadAcquired(env, game.id, held), await loadDayStarts(env, game.id)),
    creatures: creaturesOf(await loadCreatures(env, game.id), game.day || null, await loadCreatureHeld(env, game.id)), structures: structuresOf(await loadStructures(env, game.id)),
    catalog: await catalogWithRequesters(env, game), biteRules: biteRulesOf(game) });
}

// The order the passed proposals are applied in (rule 107.2), by the game's own rule for it (the applyOrder hook).
// `passed` rows carry `number`; the answer is the same rows, reordered. A carried proposal (one that passed on an earlier ballot and is
// applied tonight, src/lib/carry.js) goes before the night's own, the oldest ballot first: the game's order is applied inside each ballot,
// so a night that runs out of time carries the newest, not the oldest. Rows with no `day_ballot` are one group.
/** @rule 107.2 */
export async function orderPassed<T extends { number: number; day_ballot?: number | null }>(env: Env, game: any, passed: T[], nowMs: number): Promise<T[]> {
  const ctx = await nightContext(env, game, nowMs);
  const rules = rulesFor(game);
  const out: T[] = [];
  for (const ballot of [...new Set(passed.map((p) => p.day_ballot ?? 0))].sort((a, b) => a - b)) {
    const group = passed.filter((p) => (p.day_ballot ?? 0) === ballot);
    const plain = group.map((p: any) => ({ number: p.number, target: p.target ?? null, kind: p.kind ?? null }));
    const order = rules.applyOrder(ctx, plain).map((p: any) => p.number);
    out.push(...order.map((n: number) => group.find((p) => p.number === n)!));
  }
  return out;
}

// The next place in day n's night sequence (events.night_seq): 1 + the highest so far. Every event the night writes
// takes one, so the night reads back in execution order whichever batch wrote it. Binds (game_id, day).
/** @rule 107.2 */
export const NEXT_NIGHT_SEQ = "(SELECT COALESCE(MAX(night_seq), 0) + 1 FROM events WHERE game_id = ? AND day = ?)";

// The Era ends (rule 402.3): the winner is crowned Champion, the Era's final scores are kept, everyone's points go back to
// 0, the next Era opens the next day, and History says so. The statements for one batch, in this order (each one
// guarded by `guard`: "the night was closed by this batch" at the night's close (closeEraStatements), the landing's own guard after a landing; and the later
// ones by "this Era ended by this run", so a second run writes nothing twice): make sure the open Era has a row (a game that began before
// migration 0011), end it, write the event, reset the points, open the next Era. `close`: the Era ended as its night closed, after that night's board
// (the event says so, args.close = 1), so the NEXT night's board is the one told (ctx.eraEnded, nightInputs).
/** @rule 402.2, 402.3 */
// `then`: statements that go after the Era is recorded and before the next Era opens (the night's end, capability game-end): the next Era opens only while the game
// is still playing, so an ending tonight leaves no Era open after it (Rickshaw 404.5-404.7 prevail over 402.3).
async function eraEndStatements(env: Env, game: any, n: number, now: string, champ: { player: string; reason: string; rule: number }, before: Record<string, number>, given: { player: string; delta: number }[], guard: { sql: string; binds: any[] }, o: { close?: boolean; then?: any[] } = {}) {
  const scores: Record<string, number> = { ...before };
  for (const g of given) scores[g.player] = (scores[g.player] ?? 0) + g.delta;
  const names = new Map(((await env.DB.prepare("SELECT id, display_name FROM players WHERE game_id = ?").bind(game.id).all()).results as any[]).map((p) => [p.id, p.display_name as string]));
  const open: any = await env.DB.prepare("SELECT n, name FROM eras WHERE game_id = ? AND ended_day IS NULL").bind(game.id).first();
  const era = open?.n ?? 1;
  const ranked = Object.entries(scores).sort((a, b) => b[1] - a[1]).map(([id, pts]) => `${names.get(id) ?? "?"} ${pts}`).join(", ");
  const label = open?.name ? `Era ${era}, ${open.name},` : `Era ${era}`;
  const text = `${label} ended. ${names.get(champ.player) ?? "A player"} ${champ.reason} and is the Champion. Final scores: ${ranked}.`;
  const thisRun = `EXISTS (SELECT 1 FROM eras WHERE game_id = ? AND n = ? AND ended_day = ? AND champion_id = ?) AND ${guard.sql}`;
  const tb = [game.id, era, n, champ.player, ...guard.binds];
  return [
    env.DB.prepare(`INSERT OR IGNORE INTO eras (game_id, n, started_day) SELECT ?, 1, 1 WHERE NOT EXISTS (SELECT 1 FROM eras WHERE game_id = ?) AND ${guard.sql}`).bind(game.id, game.id, ...guard.binds),
    env.DB.prepare(`UPDATE eras SET ended_day = ?, champion_id = ?, final_scores = ? WHERE game_id = ? AND n = ? AND ended_day IS NULL AND ${guard.sql}`)
      .bind(n, champ.player, JSON.stringify(scores), game.id, era, ...guard.binds),
    env.DB.prepare(
      `INSERT INTO events (game_id, kind, text, created_at, day, phase, template, args, player_id, night_seq)
       SELECT ?, 'era_ended', ?, ?, ?, 'night', 'eraEnded', json_object('era', ?, 'rule', ?, 'reason', ?, 'scores', json(?)${o.close ? ", 'close', 1" : ""}), ?, ${NEXT_NIGHT_SEQ} WHERE ${thisRun}`,
    ).bind(game.id, text, now, n, era, champ.rule, champ.reason, JSON.stringify(scores), champ.player, game.id, n, ...tb),
    env.DB.prepare(`UPDATE players SET score = 0 WHERE game_id = ? AND ${thisRun}`).bind(game.id, ...tb),
    ...(o.then ?? []),
    env.DB.prepare(
      `INSERT OR IGNORE INTO eras (game_id, n, started_day) SELECT game_id, n + 1, ended_day + 1 FROM eras WHERE game_id = ? AND n = ? AND ended_day = ? AND champion_id = ?
         AND EXISTS (SELECT 1 FROM games WHERE id = ? AND status = 'playing')`,
    ).bind(game.id, era, n, champ.player, game.id),
  ];
}

// The passed actions the rules won't apply tonight (rules 103.8, 107.7): their type is gone, or their type's rule refuses the details as the
// rules now stand (a rule changed tonight may have narrowed them). [{id, number, player_id, reason}], in P-number order. applyAction is pure,
// so asking before enacting does not change what enacting gives.
/** @rule 103.8, 107.7 */
export async function refusedActions(env: Env, game: any, n: number, nowMs: number) {
  const rows = (await env.DB.prepare(`SELECT id, number, player_id, action FROM proposals WHERE game_id = ? AND ${nightPending()} AND kind = 'action' ORDER BY number`).bind(game.id, n).all()).results as any[];
  if (!rows.length) return [];
  const ctx = await nightContext(env, game, nowMs), rules = rulesFor(game);
  const out: { id: string; number: number; player_id: string; reason: string }[] = [];
  for (const q of rows) {
    const act = JSON.parse(q.action);
    let r: any;
    // A rule that throws sends only its own action back: it must not fail the night's other changes (rule 107.7).
    try { r = rules.applyAction(ctx, { type: act.type, params: act.params, number: q.number, player: q.player_id }); }
    catch (e) { console.error(`action P${q.number}:`, (e as any)?.message || e); r = { error: "the rule for that action type could not be applied" }; }
    if (r === null) out.push({ id: q.id, number: q.number, player_id: q.player_id, reason: GONE_REASON });
    else if (!Array.isArray(r)) out.push({ id: q.id, number: q.number, player_id: q.player_id, reason: r.error });
  }
  return out;
}

// The history's record of an applied action (rule 103.8): the proposal, its type and its details, in the night's sequence. Binds as
// stillPassed: the proposal's id last.
/** @rule 103.8 */
function actionRecord(env: Env, game: any, n: number, q: any, act: any, now: string, stillPassed: string) {
  return env.DB.prepare(
    `INSERT INTO events (game_id, kind, text, created_at, day, phase, template, args, player_id, night_seq)
     SELECT ?, 'action', ?, ?, ?, 'night', 'action', json(?), ?, ${NEXT_NIGHT_SEQ} WHERE ${stillPassed}`,
  ).bind(game.id, `P${q.number} was applied: ${act.name}, ${act.shown.map(([l, v]: string[]) => `${l.toLowerCase()} ${v}`).join(", ")}.`, now, n, JSON.stringify({ proposal: q.number, type: act.type, name: act.name, rule: act.rule, shown: act.shown }), q.player_id, game.id, n, q.id);
}

// The night takes effect (the deployed rules are the claimed commit): each applied proposal is enacted in the order
// the moderator applied and committed them (apply_seq, from its claim; NOT the live rule 107's order, which the night
// may itself have changed), its points given (rule 401, onEnacted). The Era is not decided here: it is decided once, when the
// night closes, on its final scores (rule 402.2, closeEraStatements). Returns the statements for ONE batch. Every one is guarded by
// "this proposal is still passed" (points, enacted) or "a proposal of this day is still passed" (rules_day), and the points come BEFORE
// the status changes in the batch, so a second run (or an overlapping one) gives nothing twice.
/** @rule 107.2, 401 */
export async function enactStatements(env: Env, game: any, n: number, nowMs: number) {
  // A proposal claimed before apply_seq existed (NULL) goes in P-number order, after any that have one.
  const changes = (await env.DB.prepare(`SELECT id, number, player_id, target, kind, action, day_ballot FROM proposals WHERE game_id = ? AND ${nightPending()} AND commit_sha IS NOT NULL ORDER BY apply_seq IS NULL, apply_seq, number`).bind(game.id, n).all()).results as any[];
  // The night's passed actions (rule 103.8) are applied after the rule changes, so they act on the rules as they stand tonight, in the
  // order the game's rule for it gives (107.2). The moderator never sees them: they have no commit.
  const actionRows = (await env.DB.prepare(`SELECT id, number, player_id, target, kind, action, day_ballot FROM proposals WHERE game_id = ? AND ${nightPending()} AND kind = 'action'`).bind(game.id, n).all()).results as any[];
  const ordered = [...changes, ...(actionRows.length ? await orderPassed(env, game, actionRows, nowMs) : [])];
  if (!ordered.length) return [];
  const now = nowIso(nowMs);
  const ctx = await nightContext(env, game, nowMs);
  const rules = rulesFor(game);
  const known = new Set(ctx.players.map((p: any) => p.ref as string));
  const stmts: any[] = [];
  const stillPassed = "EXISTS (SELECT 1 FROM proposals WHERE id = ? AND status = 'passed')";
  for (const q of ordered) {
    // An action also does its own thing (rule 103.8): the points its type's rule gives, after the proposal's own (401).
    const act = q.kind === "action" ? JSON.parse(q.action) : null;
    const applied = act ? rules.applyAction(ctx, { type: act.type, params: act.params, number: q.number, player: q.player_id }) : [];
    // A refused or unknown action was sent back before this (refusedActions). applyAction must answer the same twice: one that refuses only now
    // fails the night (the next tick asks again, and past the deadline the action is not applied) instead of being recorded as applied with nothing given.
    if (act && !Array.isArray(applied)) throw new RuleError(act.rule ?? 0, "applyAction", new Error("refused after it was checked: applyAction must give the same answer each time"));
    const done = Array.isArray(applied) ? applied : [];
    if (act) stmts.push(actionRecord(env, game, n, q, act, now, stillPassed));
    for (const e of [...rules.onEnacted(ctx, { number: q.number, player: q.player_id, target: q.target, kind: q.kind }), ...done]) {
      if (!known.has(e.player)) continue; // onEnacted can only return points (hooks.js refuses anything else)
      stmts.push(env.DB.prepare(`UPDATE players SET score = score + ? WHERE game_id = ? AND id = ? AND ${stillPassed}`).bind(e.delta, game.id, e.player, q.id));
      stmts.push(env.DB.prepare(
        `INSERT INTO events (game_id, kind, text, created_at, day, phase, template, args, player_id, night_seq)
         SELECT ?, 'points', ?, ?, ?, 'night', 'points', json_object('proposal', ?, 'delta', ?, 'rule', ?), ?, ${NEXT_NIGHT_SEQ} WHERE ${stillPassed}`,
      ).bind(game.id, `+${e.delta}: ${e.reason}`, now, n, q.number, e.delta, e.rule, e.player, game.id, n, q.id));
    }
  }
  stmts.push(env.DB.prepare(`UPDATE games SET rules_day = ? WHERE id = ? AND rules_day < ? AND EXISTS (SELECT 1 FROM proposals WHERE game_id = ? AND ${nightPending()} AND kind != 'action')`).bind(n, game.id, n, game.id, n));
  // Each enacted proposal raises its rule's revision by one (rule 107.2): 1 + the proposals enacted on it before, counted
  // by the rule they change (a clause, 402.1, is rule 402; an added rule is its new number).
  for (const q of ordered) {
    stmts.push(env.DB.prepare(
      `UPDATE proposals SET status = 'enacted', decided_at = ?,
         rev = CASE WHEN kind = 'action' THEN NULL ELSE 1 + (SELECT COUNT(*) FROM proposals e WHERE e.game_id = proposals.game_id AND e.status = 'enacted' AND e.kind != 'action'
           AND CAST(CASE WHEN e.kind = 'add' THEN e.new_num ELSE e.target END AS INTEGER) = CAST(CASE WHEN proposals.kind = 'add' THEN proposals.new_num ELSE proposals.target END AS INTEGER)) END
       WHERE id = ? AND status = 'passed'`,
    ).bind(now, q.id));
  }
  return stmts;
}


// A proposal landed after its night (src/lib/landed.js, the moderator route `landed`): it passed but the night did not apply it, an operator committed it afterwards, and it
// is enacted now. Its enactment takes effect exactly as the night's does (enactStatements): the game's onEnacted points (rule 401) and the end-of-day Era check (rule 402,
// dayEnd), computed from the same hooks. Idempotency is the night's own: every statement is guarded by "this proposal is still not_applied" (the landing's status UPDATE comes
// AFTER these in the batch and is what leaves that state), so a second or racing call pays nothing twice. `extra` is the route's all-or-none guard (binds appended).
// The Era, if it ends, ends on the day it is landed (game.day). Returns the statements for ONE batch, to put before the status UPDATEs.
/** @rule 107.2, 401, 402 */
export async function landedEnactStatements(env: Env, game: any, ids: string[], nowMs: number, extra: { sql: string; binds: any[] }) {
  if (!ids.length) return [];
  const rows = (await env.DB.prepare(`SELECT id, number, player_id, target, kind FROM proposals WHERE game_id = ? AND id IN (${ids.map(() => "?").join(",")}) ORDER BY number`).bind(game.id, ...ids).all()).results as any[];
  const now = nowIso(nowMs), n = game.day || 1;
  const ctx = await nightContext(env, game, nowMs);
  const rules = rulesFor(game);
  const before: Record<string, number> = Object.fromEntries(ctx.players.map((p: any) => [p.ref, p.score]));
  const known = new Set(Object.keys(before));
  const given: { player: string; delta: number }[] = [];
  const stmts: any[] = [];
  const stillNotApplied = `EXISTS (SELECT 1 FROM proposals WHERE id = ? AND status = 'not_applied') AND ${extra.sql}`;
  for (const q of rows) {
    for (const e of rules.onEnacted(ctx, { number: q.number, player: q.player_id, target: q.target, kind: q.kind })) {
      if (!known.has(e.player)) continue;
      given.push({ player: e.player, delta: e.delta });
      stmts.push(env.DB.prepare(`UPDATE players SET score = score + ? WHERE game_id = ? AND id = ? AND ${stillNotApplied}`).bind(e.delta, game.id, e.player, q.id, ...extra.binds));
      stmts.push(env.DB.prepare(
        `INSERT INTO events (game_id, kind, text, created_at, day, phase, template, args, player_id, night_seq)
         SELECT ?, 'points', ?, ?, ?, 'night', 'points', json_object('proposal', ?, 'delta', ?, 'rule', ?), ?, ${NEXT_NIGHT_SEQ} WHERE ${stillNotApplied}`,
      ).bind(game.id, `+${e.delta}: ${e.reason}`, now, n, q.number, e.delta, e.rule, e.player, game.id, n, q.id, ...extra.binds));
    }
  }
  const champ = rules.dayEnd(ctx, { before, given, enacted: rows.map((q) => q.number) }).find((e: any) => known.has(e.player));
  if (champ) {
    const anyLeft = `EXISTS (SELECT 1 FROM proposals WHERE game_id = ? AND id IN (${ids.map(() => "?").join(",")}) AND status = 'not_applied') AND ${extra.sql}`;
    stmts.push(...(await eraEndStatements(env, game, n, now, champ, before, given.map((g) => ({ ...g })), { sql: anyLeft, binds: [game.id, ...ids, ...extra.binds] })));
  }
  return stmts;
}

/**
 * The Era's win (rules 402.2, 402.3), decided ONCE a night, as the night closes (finalizeDay in src/lib/day.ts; Buster, 2026-12-06: "make the era end only at the end of
 * all the night's actions have taken place"). Every point the night gave is in by then (the rule changes' and actions' at the first deploy, 401.1 and 103.8; the board's,
 * 401.2 and every other night rule) and every payment the night could make is made (803.2), so a win never resets the scores before the night's payments and no later point
 * of the night is lost to the reset. The game's dayEnd hook is asked as it always was, with the night's points in the order given (`given`: the night's 'points' lines,
 * night_seq order, each player's made non-decreasing by finalGiven) and the scores they started from (`before`: each final score less those), so points paid for
 * commissions tonight no longer count toward winning (801.4), nor does a score a player passed and then lost: the first player given the points that bring them to the winning score on their final count wins. A night whose day already ended an Era
 * (a landing) decides nothing more, and neither does a game that is over (the board ended it, 404). A rule's dayEnd that throws keeps the night open (`retry`, before the deploy deadline) or, past it, is skipped with its History line
 * (rule 107.6). Returns statements for the closing batch, each guarded by `guard` (the night was closed by that batch).
 * @rule 402.2, 402.3, 801.4
 */
export async function closeEraStatements(env: Env, game: any, n: number, nowMs: number, guard: { sql: string; binds: any[] }, o: { retry?: boolean } = {}) {
  // A game the night's board ended (rule 404) has no next Era and no night's end.
  const g: any = await env.DB.prepare("SELECT status FROM games WHERE id = ?").bind(game.id).first();
  if (g?.status !== "playing") return [];
  const rules = rulesFor(game), ends = rules.implementers("nightEnd").length > 0;
  // The Champion the game records as the night begins (capability game-end): read before tonight's decision is written, which happens only in this batch.
  const champion = ends ? (((await env.DB.prepare("SELECT champion_id FROM eras WHERE game_id = ? AND ended_day IS NOT NULL ORDER BY n DESC LIMIT 1").bind(game.id).first()) as any)?.champion_id ?? null) : null;
  let ctx: any = null;
  /** @rule 402.3, 404 */
  const context = async () => (ctx ??= await nightContext(env, game, nowMs));
  const era = await decideEra(env, game, n, nowMs, guard, o, context);
  if (!ends) return era.win ? eraEndStatements(env, game, n, nowIso(nowMs), era.win.champ, era.win.before, era.win.given, guard, { close: true }) : era.stmts;
  const open: any = era.win ? await env.DB.prepare("SELECT n, name FROM eras WHERE game_id = ? AND ended_day IS NULL").bind(game.id).first() : null;
  const won = era.win ? { era: open?.n ?? 1, name: open?.name ?? null, winner: era.win.champ.player, reason: era.win.champ.reason } : null;
  const end = await nightEndStatements(env, game, n, nowMs, guard, { won, champion }, o, await context());
  return era.win ? eraEndStatements(env, game, n, nowIso(nowMs), era.win.champ, era.win.before, era.win.given, guard, { close: true, then: end }) : [...era.stmts, ...end];
}

/** A History line for a night rule that failed past the deploy deadline and is skipped (rule 107.6), guarded like the night's close. @rule 107.6 */
function ruleSkippedStatement(env: Env, game: any, n: number, nowMs: number, guard: { sql: string; binds: any[] }, e: any) {
  const rule = e?.rule ?? 0, why = skipReason("code", String(e?.cause?.message ?? e?.message ?? e));
  return env.DB.prepare(
    `INSERT INTO events (game_id, kind, text, created_at, day, phase, template, args, player_id, night_seq)
     SELECT ?, 'rule_skipped', ?, ?, ?, 'night', 'ruleSkipped', json(?), NULL, ${NEXT_NIGHT_SEQ} WHERE ${guard.sql}`,
  ).bind(game.id, `Rule ${rule} didn't act tonight: ${why}.`, nowIso(nowMs), n, JSON.stringify({ rule, why }), game.id, n, ...guard.binds);
}

/**
 * Whether tonight's final scores win the Era (rules 402.2, 402.3): {win: {champ, before, given}} when they do, else {stmts} (nothing, or the skipped line of a dayEnd
 * that failed past the deadline). @rule 402.2, 402.3, 801.4
 */
async function decideEra(env: Env, game: any, n: number, nowMs: number, guard: { sql: string; binds: any[] }, o: { retry?: boolean }, context: () => Promise<any>): Promise<{ stmts: any[]; win?: { champ: any; before: Record<string, number>; given: { player: string; delta: number }[] } }> {
  if (await env.DB.prepare("SELECT 1 AS x FROM eras WHERE game_id = ? AND ended_day = ?").bind(game.id, n).first()) return { stmts: [] };
  const rows = (await env.DB.prepare(
    `SELECT player_id, CAST(json_extract(args, '$.delta') AS INTEGER) AS delta FROM events
     WHERE game_id = ? AND day = ? AND kind = 'points' AND phase = 'night' AND player_id IS NOT NULL ORDER BY night_seq IS NULL, night_seq, id`,
  ).bind(game.id, n).all()).results as any[];
  const enacted = ((await env.DB.prepare(ENACTED_TONIGHT_SQL).bind(game.id, ...nightDecidedBinds(n)).all()).results as any[]).map((r) => r.number as number);
  if (!rows.length && !enacted.length) return { stmts: [] };
  const ctx = await context();
  const final: Record<string, number> = Object.fromEntries(ctx.players.map((p: any) => [p.ref, p.score ?? 0]));
  const known = new Set(Object.keys(final));
  // On the final scores (402.3): each player's points made non-decreasing in the order given, so a player who passed the winning score and lost points later that
  // night is judged on what they end with (Codex P2 on #248; src/engine/era-close.js).
  const { before, given } = finalGiven(final, rows.map((r) => ({ player: r.player_id as string, delta: r.delta as number })));
  let champ: any = null;
  try {
    champ = rulesFor(game).dayEnd(ctx, { before, given, enacted }).find((e: any) => known.has(e.player)); // dayEnd can only return a champion
  } catch (e: any) {
    if (o.retry) throw e;
    console.error(`night ${game.slug} ${n}: the Era check failed past the deadline:`, e?.message || e);
    return { stmts: [ruleSkippedStatement(env, game, n, nowMs, guard, e)] };
  }
  return champ ? { stmts: [], win: { champ, before, given } } : { stmts: [] };
}

/**
 * The night's end (rule 404; capability game-end, src/engine/capabilities/game-end.js): the game's nightEnd rules are asked once, after the Era is decided, with the Era
 * tonight decided (`won`), the Champion recorded when the night began (`champion`) and every ended Era; an endGame they give ends the game in the same closing batch.
 * Its statements are guarded like the night's close (`guard`: closed by this batch, the game still playing) and, when an Era was won tonight, by that Era being recorded
 * with that winner, so an ending that follows from the win never lands without it. A rule that throws, or names a player the game does not have, ends nothing: before
 * the deploy deadline the night stays open (`retry`), after it the rule is skipped with its History line (rule 107.6). @rule 404, 107.6
 */
async function nightEndStatements(env: Env, game: any, n: number, nowMs: number, guard: { sql: string; binds: any[] }, info: { won: any; champion: string | null }, o: { retry?: boolean }, ctx: any) {
  const eras = ((await env.DB.prepare("SELECT n, name, champion_id, ended_day FROM eras WHERE game_id = ? AND ended_day IS NOT NULL ORDER BY n").bind(game.id).all()).results as any[])
    .map((r) => ({ era: r.n, name: r.name ?? null, champion: r.champion_id ?? null, day: r.ended_day }));
  if (info.won) eras.push({ era: info.won.era, name: info.won.name, champion: info.won.winner, day: n });
  const names = new Map<string, string>(ctx.players.map((p: any) => [p.ref, p.name ?? null]));
  let end: any = null;
  try {
    end = rulesFor(game).nightEnd(ctx, { won: info.won, champion: info.champion, eras });
    if (end && end.player !== null && !names.has(end.player)) throw new RuleError(end.rule, "nightEnd", new Error(`endGame names a player the game does not have (${end.player})`));
  } catch (e: any) {
    if (o.retry) throw e;
    console.error(`night ${game.slug} ${n}: the night's end failed past the deadline:`, e?.message || e);
    return [ruleSkippedStatement(env, game, n, nowMs, guard, e)];
  }
  if (!end) return [];
  const sql = guard.sql + (info.won ? " AND EXISTS (SELECT 1 FROM eras WHERE game_id = ? AND n = ? AND ended_day = ? AND champion_id = ?)" : "");
  const binds = [...guard.binds, ...(info.won ? [game.id, info.won.era, n, info.won.winner] : [])];
  const who = end.player ? ((await env.DB.prepare("SELECT display_name FROM players WHERE game_id = ? AND id = ?").bind(game.id, end.player).first()) as any)?.display_name ?? null : null;
  return endGameStatements(env, game, n, { ending: null, name: end.name, player: end.player, reason: end.reason, rule: end.rule }, who, nowIso(nowMs), sql, binds);
}

// ---- the night's board (rules 602, 603, 404) -------------------------------------------------------------------------------
// The guard every board statement carries: the night's board has not run (days.board_at is empty) and the game is still playing.
// Binds: game id, night, game id.
export const BOARD_OPEN = "(SELECT board_at FROM days WHERE game_id = ? AND n = ?) IS NULL AND EXISTS (SELECT 1 FROM games WHERE id = ? AND status = 'playing')";

/**
 * The plain reason History gives for a night rule that was skipped (rule 107.6): what failed, in a sentence a player can read, cut short. @rule 107.6
 */
export function skipReason(stage: string, message: string): string {
  const m = String(message || "unknown error").replace(/\s+/g, " ").trim().replace(/[.\s]+$/, "").slice(0, 200);
  return stage === "code" ? `its code failed (${m})` : stage === "board" ? `the board could not take what it did (${m})` : m;
}

/** The hearts a new player starts with (rule 601.1). @rule 601.1 */
export function heartsStart(game: { slug: string; settings: string }): number {
  return gameSettings(game)["hearts.start"];
}

// Whether the night places what was built: the game's deployed rulebook has clause 701.5 (the same gate as 701.4 and 803.2). A game that has not adopted it,
// or repealed it, places nothing: no behaviour a rule does not state.
const placementBooks = new WeakMap<object, boolean>();
/** @rule 701.5 */
export function placementOn(game: { slug: string }): boolean {
  const { bundle } = bundleFor(game);
  let on = placementBooks.get(bundle);
  if (on === undefined) { on = !!parseBook(bundle.rulesMd).byNum["701"]?.clauses.some((c: any) => c.num === "701.5"); placementBooks.set(bundle, on); }
  return on;
}

/**
 * The creatures and structures built tonight that no row on the board has yet, and where each goes (rule 701.5): the game's `placement` hook decides (a tile, or null for
 * "not placed"); with no answer the placement capability picks at random (src/engine/capabilities/placement.js). Returns its appear / place effects, the creatures and structures
 * they make (for the night's own context) and `noRoom`. @rule 701.5
 */
async function placeBuilt(env: Env, game: any, n: number, ctx: any, nextId: number) {
  if (!placementOn(game)) return { effects: [], creatures: [], structures: [], noRoom: [] as string[] };
  const day = new Map<string, number>(((bundleFor(game).bundle as any).catalog ?? []).map((b: any) => [b.id, b.day]));
  // Built after last night's board (a later round of that night, 803.2): placed by this board, the first after its build.
  const late = new Set(((await env.DB.prepare(
    `SELECT 'W' || t.number AS w FROM ticket_log l JOIN tickets t ON t.id = l.ticket_id WHERE t.game_id = ? AND l.day = ? AND l.kind = 'done'
       AND l.at > (SELECT board_at FROM days WHERE game_id = ? AND n = ?)`,
  ).bind(game.id, n - 1, game.id, n - 1).all()).results as any[]).map((r) => r.w as string));
  const fresh = ctx.catalog.filter((e: any) => (e.kind === "creature" || e.kind === "structure") && (day.get(e.id) === n || (day.get(e.id) === n - 1 && late.has(e.madeBy))));
  if (!fresh.length) return { effects: [], creatures: [], structures: [], noRoom: [] as string[] };
  const had = new Set(((await env.DB.prepare("SELECT entry_id FROM creatures WHERE game_id = ? UNION SELECT entry_id FROM structures WHERE game_id = ?").bind(game.id, game.id).all()).results as any[]).map((r) => r.entry_id));
  const rules = rulesFor(game);
  return choosePlacements({ entries: fresh.filter((e: any) => !had.has(e.id)), ask: (e: any) => rules.placement(ctx, e), ctx, nextId });
}

/**
 * The drawing the board shows for each creature on it (rule 701.1): the entry id the game's creatureDrawing hook answers, as {creature id: entry id}; a creature the rules
 * have no say about, or whose answer names no catalog entry, is left out (its own drawing). A rule that throws is logged and leaves the creatures with their own.
 * @rule 701.1
 */
export function creatureDrawings(game: any, ctx: any): Record<number, string> {
  const rules = rulesFor(game), known = new Set(ctx.catalog.map((e: any) => e.id)), out: Record<number, string> = {};
  if (!rules.implementers("creatureDrawing").length) return out;
  for (const c of ctx.creatures) {
    try { const id = rules.creatureDrawing(ctx, c); if (id !== undefined && known.has(id)) out[c.id] = id; }
    catch (e: any) { console.error(e?.message || e); }
  }
  return out;
}

/** Does the game have any rule that answers sitePanels (rule 702.1)? The panels route asks the rules only then. @rule 702.1 */
export const hasSitePanels = (game: any): boolean => rulesFor(game).implementers("sitePanels").length > 0;

/**
 * The panels `viewer` (a player ref) sees now (rule 702.1; capability site-panels): the game's sitePanels hook answers, each checked against the catalog. Never throws: a rule that throws or
 * answers a panel the site can't draw is logged with its number and left out, so the page still loads without that panel. @rule 702.1
 */
export function sitePanelsOf(game: any, ctx: any, viewer: { ref: string }): any[] {
  const rules = rulesFor(game);
  if (!rules.implementers("sitePanels").length) return [];
  try {
    const r = rules.sitePanels(ctx, viewer);
    for (const p of r.problems) console.error(`rule ${p.rule} (sitePanels) refused: ${p.message}`);
    return r.panels;
  } catch (e: any) { console.error(e?.message || e); return []; }
}

/**
 * The items the board draws on each player's avatar (rule 701.1, capability avatar-marks): {player ref: [item entry ids]}, from the game's avatarMarks hook, in rule order, at most 3 each. A player the rules say
 * nothing about is left out. A rule that throws, or answers what the engine can't use, is logged with its rule number and contributes nothing: the board is drawn without it, never refused.
 * @rule 701.1
 */
export function avatarMarksOf(game: any, ctx: any): Record<string, string[]> {
  const rules = rulesFor(game), out: Record<string, string[]> = {}, logged = new Map<number, string>();
  if (!rules.implementers("avatarMarks").length) return out;
  for (const p of ctx.players) {
    try {
      const { marks, problems } = rules.avatarMarks(ctx, p);
      for (const x of problems) if (!logged.has(x.rule)) logged.set(x.rule, x.message);   // one line a rule a request, not one a player
      if (marks.length) out[p.ref] = marks;
    } catch (e: any) { console.error(e?.message || e); }
  }
  for (const [rule, message] of logged) console.error(`rule ${rule} (avatarMarks): ${message}`);
  return out;
}

/**
 * Everything night n's board is built from, read once: tonight's enacted proposals, the players, creatures and structures, the tiles, the spellbook, the Era this night's count
 * closed (402.3, capability era-ended), what every player did on the day that is ending ("today" to the night's rules: ctx.leftToday, ctx.today, 504.2, 704.1), the creature rows
 * and the once-grants already given. The night (nightBoardStatements) and the moderator's read-only copy of it (nightState, for the night simulation) share this one loader,
 * so what the simulation is given cannot drift from what the night reads. @rule 602.3
 */
export async function nightInputs(env: Env, game: any, n: number, nowMs: number) {
  const applied = ((await env.DB.prepare(ENACTED_TONIGHT_SQL).bind(game.id, ...nightDecidedBinds(n)).all()).results as any[]).map((r) => r.number as number);
  const ctx: any = await nightContext(env, game, nowMs);
  const maxId: any = await env.DB.prepare("SELECT COALESCE(MAX(id), 0) AS m FROM creatures").first(); // creatures.id is one key across every game in the database
  const nextId = (maxId?.m ?? 0) + 1;
  const tileRows = await loadTiles(env, game.id);
  const book = await loadSpellbook(env, game.id, game.day || null, hasSpellbook(game));
  // The Era the board is told about (rule 402.3, capability era-ended): the one that ended as last night closed (after last night's board: closeEraStatements marks
  // its line args.close), or one that ended today, before tonight's board (a landing). An Era ended before last night's board was told to that board.
  const eraEnded = eraEndedOf(await env.DB.prepare(
    `SELECT n, name, champion_id, ended_day FROM eras e WHERE e.game_id = ? AND (e.ended_day = ? OR (e.ended_day = ? AND EXISTS (SELECT 1 FROM events x
       WHERE x.game_id = e.game_id AND x.kind = 'era_ended' AND x.day = e.ended_day AND json_extract(x.args, '$.close') = 1))) ORDER BY e.ended_day DESC LIMIT 1`,
  ).bind(game.id, n, n - 1).first());
  const [leftToday, today] = await Promise.all([loadLeftToday(env, game.id, n), loadToday(env, game.id, n)]);
  const rows = await loadCreatures(env, game.id);
  const granted = await loadOnceGrants(env, game.id);
  const visits = usesVisits(game) ? await loadVisits(env, game.id) : [];
  const era = await loadEra(env, game.id);   // the Era in play as the night's rules run (ctx.era); the one that ends tonight is decided after them (402.3)
  return { applied, ctx, nextId, tileRows, book, eraEnded, era, leftToday, today, visits, rows, granted };
}

/**
 * The night state for the moderator's simulation (moderator/night-sim.mjs), exactly as night n's board would read it now: reads only. The shape is the simulation's "night
 * state" document. `hadEntries` are the creature and structure entries that have ever had a row (an entry built tonight that is not among them is placed first, 701.5).
 * @rule 107.4, 602.3
 */
export async function nightState(env: Env, game: any, n: number, nowMs: number) {
  const i = await nightInputs(env, game, n, nowMs);
  const seen = new Map<number, any>(i.ctx.creatures.map((c: any) => [c.id, c]));
  const had = ((await env.DB.prepare("SELECT entry_id FROM creatures WHERE game_id = ? UNION SELECT entry_id FROM structures WHERE game_id = ?").bind(game.id, game.id).all()).results as any[]).map((r) => r.entry_id as string);
  return {
    source: "moderator", approx: [] as string[], day: n, now: nowIso(nowMs),
    players: i.ctx.players.map((p: any) => ({ ...p })),
    creatures: i.rows.map((c) => ({ ...seen.get(c.id), restsNight: c.rests_night ?? null })),
    structures: i.ctx.structures.map((o: any) => ({ ...o })),
    tiles: i.tileRows,
    requesters: Object.fromEntries(i.ctx.catalog.filter((e: any) => e.madeBy && e.requester).map((e: any) => [e.madeBy, e.requester])),
    eraEnded: i.eraEnded, era: i.era, leftToday: i.leftToday, today: i.today, visits: i.visits, spells: i.book.spells, firstFinders: i.book.firstFinders, itemNames: i.book.itemNames,
    granted: i.granted, applied: i.applied, nextCreatureId: i.nextId, hadEntries: had,
  };
}

/**
 * The statements for night n's board, or null when the game's rules have nothing to run (no `night` hook) or it already ran. Builds the context, asks
 * rules.night(ctx, {applied}) (every night, a quiet one included, each rule on the board the one before it left: runNight), applies its effects in order to an in-memory copy (createBoard), asks rules.ending
 * when someone died, and returns ONE batch, every statement guarded by BOARD_OPEN and the last one setting days.board_at, so a retried night applies
 * nothing twice. @rule 602.3, 603.3, 404
 */
export async function nightBoardStatements(env: Env, game: any, n: number, nowMs: number, o: { hold?: boolean; replay?: boolean } = {}) {
  const rules = rulesFor(game);
  if (!rules.implementers("night").length) return null;
  const done: any = await env.DB.prepare("SELECT board_at FROM days WHERE game_id = ? AND n = ?").bind(game.id, n).first();
  if (!done || done.board_at) return null;
  const { applied, ctx, nextId, tileRows, book, eraEnded, era, leftToday, today, visits, rows, granted } = await nightInputs(env, game, n, nowMs);
  const tiles = makeTiles(tileRows);
  const rng = rngOf(env, game, `night ${n}`), biteRules = biteRulesOf(game);
  const base = { day: game.day || null, now: nowIso(nowMs), settings: ctx.settings, catalog: ctx.catalog, tiles, rng, biteRules, eraEnded, era, leftToday, today, visits, firstFinders: book.firstFinders, itemNames: book.itemNames };
  const placed = await placeBuilt(env, game, n, makeContext({ ...base, players: ctx.players.map((p: any) => ({ ...p })), creatures: ctx.creatures, structures: ctx.structures }), nextId);
  const full = makeContext({ ...base, spells: book.spells, players: ctx.players.map((p: any) => ({ ...p })), creatures: [...ctx.creatures, ...placed.creatures],
    structures: [...ctx.structures, ...placed.structures], nextCreatureId: nextId + placed.creatures.length });
  // The night's rules run one at a time, lowest rule number first (rule 602.6): each is given the board as the rules before it left it (their steps, appearances, moves,
  // bites, deaths and risings), not the board the night started with, so two rules cannot plan onto one tile. The effects go onto one in-memory board in that order, which
  // is the same as applying the whole list once, so the batch below (History, ids, the BOARD_OPEN guards) is as it has always been.
  const resting = new Map<number, boolean>(ctx.creatures.map((c: any) => [c.id, c.resting]));
  const board = createBoard({
    n, tiles, catalog: ctx.catalog, nextId, structures: ctx.structures, granted, maxHearts: heartsStart(game), spells: book.spells,
    // A rule may refuse a creature's step (526.1, capability `step-guard`): asked with the board as the earlier rules left it (602.6).
    stepGuard: rules.implementers("stepAllowed").length ? (c: any, to: any, snap: any) => { const sctx = makeContext({ ...base, ...snap }); const cr = sctx.creatures.find((k: any) => k.id === c.id); return cr ? rules.stepAllowed(sctx, cr, to) : null; } : null,
    players: ctx.players.map((p: any) => ({ ...p })),
    creatures: rows.map((c) => ({ id: c.id, entry: c.entry_id, x: c.x, y: c.y, z: c.z, hearts: c.hearts, restsNight: c.rests_night, resting: !!resting.get(c.id), items: ctx.creatures.find((k: any) => k.id === c.id)?.items ?? {} })),
  });
  board.apply(placed.effects);
  // One rule that fails (its code throws, or the night or the board refuses its effects) is skipped for the night and the others run (rule 107.6): none of its effects
  // are on the board, History says it did not act, and the moderator is told (the pending route lists the night's skips). Before this, one such rule held the whole
  // board until the deadline and then the night ended with no board at all (night 8, Rickshaw 401.2).
  const skipped: { rule: number; why: string }[] = [];
  /** @rule 107.6 */
  const skip = ({ rule, stage, message }: { rule: number; stage: string; message: string }) => {
    console.error(`night ${game.slug} ${n}: rule ${rule} skipped (${stage}):`, message);
    skipped.push({ rule, why: skipReason(stage, message) });
  };
  runNight(rules, board, { ctx: full, base, info: { applied }, skip });
  // Held for a fix (rule 107.6; moderator/supervisor.mjs): while the night still has time (`o.hold`), a rule that failed keeps the board waiting instead of being skipped.
  // Nothing has been written, so the next tick runs the WHOLE board again, in order (602.6), on the fixed rules once the supervisor's fix is deployed. The error names
  // each rule the way a RuleError does ("rule 507 (night) failed: ..."): it is kept on the day (last_error) and the pending route shows it to the supervisor.
  if (o.hold && skipped.length) throw new Error(skipped.map((s) => `rule ${s.rule} (night) failed: ${s.why}`).join("; "));
  const res = board.result();
  const now = nowIso(nowMs);
  const names = new Map(((await env.DB.prepare("SELECT id, display_name, color, mirrored FROM players WHERE game_id = ?").bind(game.id).all()).results as any[]).map((p) => [p.id, { name: p.display_name as string, color: p.color as string, mirrored: p.mirrored as number }]));
  /** @rule 603.1 */
  const pn = (ref: string) => { const p = names.get(ref); return p ? who(p.name, p.color) : "A player"; };
  /** @rule 602.3 */
  const entryName = (id: string) => ((bundleFor(game).bundle as any).catalog ?? []).find((e: any) => e.id === id)?.name ?? id;
  /** @rule 602.3 */
  const tileOf = (x: number, y: number, z: number) => tileLabel(x, y, z);
  const open = BOARD_OPEN, ob = [game.id, n, game.id];
  const stmts: any[] = [];
  /** @rule 603.1 */
  const ev = (kind: string, text: string, template: string, args: any, player: string | null) =>
    stmts.push(env.DB.prepare(
      `INSERT INTO events (game_id, kind, text, created_at, day, phase, template, args, player_id, night_seq)
       SELECT ?, ?, ?, ?, ?, 'night', ?, json(?), ?, ${NEXT_NIGHT_SEQ} WHERE ${open}`,
    ).bind(game.id, kind, text, now, n, template, JSON.stringify(args), player, game.id, n, ...ob));
  const byId = new Map<number, any>();
  // A built entry that found no room is not placed, and History says so (rule 701.5: "If no tile qualifies, none appears", as in 602.3).
  for (const id of placed.noRoom) ev("no_room", `${entryName(id)} found no room.`, "no_room", { entry: id }, null);
  // The words of the spells waiting to be cast (rule 704.1): History tells them when the night casts one.
  const words = new Map(((await env.DB.prepare("SELECT id, name, text FROM item_spells WHERE game_id = ? AND cast_night IS NULL").bind(game.id).all()).results as any[]).map((r) => [r.id as number, r]));
  /** @rule 704.1 */
  const itemName = (id: string) => itemLabel(entryName(id), book.itemNames[id]?.name);
  for (const op of res.ops) {
    if (op.op === "appear") {
      byId.set(op.id, op);
      stmts.push(env.DB.prepare(`INSERT INTO creatures (id, game_id, entry_id, x, y, z, hearts, appeared_day) SELECT ?, ?, ?, ?, ?, ?, ?, ? WHERE ${open}`).bind(op.id, game.id, op.entry, op.x, op.y, op.z, op.hearts, n, ...ob));
      ev("appeared", `${entryName(op.entry)} appeared at ${tileOf(op.x, op.y, op.z)}.`, "appeared", { creature: op.id, entry: op.entry }, null);
    } else if (op.op === "grant") {
      // A rule gave a player items at night (rule 704.1): they hold them when the next day opens. A once-grant is recorded as `rule:<id>` and skipped for a player who has it.
      const item = itemEntriesOf(game).find((i) => i.id === op.entry);
      if (!item) throw new RuleError(op.rule ?? 0, "night", new Error(`grant names ${op.entry}, which is not an item entry of the catalog`));
      stmts.push(...grantStatements(env, game, op.player, item, op.count, { now, rule: op.rule, grantId: op.once ? `rule:${op.once}` : null, skipIfGiven: !!op.once, night: { n, open, ob, seq: NEXT_NIGHT_SEQ } }));
    } else if (op.op === "points") {
      // A rule gave a player points at night (rule 401), never below 0: the score goes up or down by what the board really changed, and History says "+1: <reason>".
      stmts.push(env.DB.prepare(`UPDATE players SET score = MAX(0, score + ?) WHERE game_id = ? AND id = ? AND ${open}`).bind(op.delta, game.id, op.player, ...ob));
      ev("points", `${op.delta > 0 ? "+" : ""}${op.delta}: ${op.reason}`, "points", { delta: op.delta }, op.player);
    } else if (op.op === "item_moved") {
      // A rule passed an item from one player to another (rule 704.1): the receiver is written first, guarded by "the giver still holds one", and the giver's count goes down last (as a grant's
      // skip does), so each guard reads the state before this pass. Logged in item_moves as a 'move', never a give.
      const held = "EXISTS (SELECT 1 FROM player_items WHERE game_id = ? AND player_id = ? AND entry_id = ? AND count >= 1)";
      const hb = [game.id, op.from, op.entry];
      stmts.push(env.DB.prepare(`INSERT INTO player_items (game_id, player_id, entry_id, count) SELECT ?, ?, ?, 1 WHERE ${held} AND ${open} ON CONFLICT (game_id, player_id, entry_id) DO UPDATE SET count = count + 1`).bind(game.id, op.to, op.entry, ...hb, ...ob));
      stmts.push(env.DB.prepare(`INSERT INTO item_moves (game_id, kind, player_id, from_player_id, entry_id, rule, day, created_at) SELECT ?, 'move', ?, ?, ?, ?, ?, ? WHERE ${held} AND ${open}`).bind(game.id, op.to, op.from, op.entry, op.rule, n, now, ...hb, ...ob));
      stmts.push(env.DB.prepare(
        `INSERT INTO events (game_id, kind, text, created_at, day, phase, template, args, player_id, night_seq)
         SELECT ?, 'item_passed', ?, ?, ?, 'night', 'itemPassed', json(?), ?, ${NEXT_NIGHT_SEQ} WHERE ${held} AND ${open}`,
      ).bind(game.id, `${pn(op.from)} passed a ${itemName(op.entry)} to ${pn(op.to)}.`, now, n, JSON.stringify({ from: op.from, to: op.to, entry: op.entry }), op.to, game.id, n, ...hb, ...ob));
      stmts.push(env.DB.prepare(`UPDATE player_items SET count = count - 1 WHERE game_id = ? AND player_id = ? AND entry_id = ? AND count >= 1 AND ${open}`).bind(game.id, op.from, op.entry, ...ob));
    } else if (op.op === "take") {
      // A rule took items away from a player at night (rule 704.1; capability `item-use`): only while they still hold what the board saw, so a retried night takes once. The line is written first
      // (its guard reads the holdings), the count goes down last, as a pass does.
      const held = "EXISTS (SELECT 1 FROM player_items WHERE game_id = ? AND player_id = ? AND entry_id = ? AND count >= ?)";
      const hb = [game.id, op.player, op.entry, op.count];
      const label = `${entryName(op.entry)} (${op.entry})`;
      stmts.push(env.DB.prepare(
        `INSERT INTO events (game_id, kind, text, created_at, day, phase, template, args, player_id, night_seq)
         SELECT ?, 'item_taken', ?, ?, ?, 'night', 'itemTaken', json(?), ?, ${NEXT_NIGHT_SEQ} WHERE ${held} AND ${open}`,
      ).bind(game.id, `${names.get(op.player)?.name ?? "A player"} lost ${op.count === 1 ? `a ${label}` : `${op.count} of ${label}`}.`, now, n, JSON.stringify({ player: op.player, entry: op.entry, count: op.count }), op.player, game.id, n, ...hb, ...ob));
      stmts.push(env.DB.prepare(`UPDATE player_items SET count = count - ? WHERE game_id = ? AND player_id = ? AND entry_id = ? AND count >= ? AND ${open}`).bind(op.count, game.id, op.player, op.entry, op.count, ...ob));
    } else if (op.op === "spell_cast") {
      // A rule cast a written spell (rule 704.1): it is marked cast (on its target, or on no one) and History tells its name, its text and its effect, the first time anyone but its writer sees them.
      const w = words.get(op.spell);
      if (!w) throw new RuleError(op.rule ?? 0, "night", new Error(`castSpell names spell ${op.spell}, which is not waiting to be cast`));
      stmts.push(env.DB.prepare(`UPDATE item_spells SET target_id = ?, cast_night = ? WHERE game_id = ? AND id = ? AND cast_night IS NULL AND ${open}`).bind(op.target, n, game.id, op.spell, ...ob));
      ev("spell_cast", `${pn(op.caster)} cast the spell "${w.name}" (${effectLabel(op.effect) ?? op.effect}): ${w.text} ${op.target ? `It landed on ${pn(op.target)}.` : "It landed on no one."}`, "spellCast",
        { spell: op.spell, caster: op.caster, target: op.target, effect: op.effect, entry: op.entry }, op.target ?? op.caster);
    } else if (op.op === "place") {
      // One a later rule took away again this same night (`gone`) gets no row; History tells both, in order (101.2).
      if (!op.gone) stmts.push(env.DB.prepare(`INSERT INTO structures (game_id, entry_id, x, y, z, w, h, variant, placed_day) SELECT ?, ?, ?, ?, ?, ?, ?, ?, ? WHERE ${open}`).bind(game.id, op.entry, op.x, op.y, op.z, op.w, op.h, op.variant ?? null, n, ...ob));
      ev("placed", `${entryName(op.entry)} was placed at ${tileOf(op.x, op.y, op.z)}.`, "placed", { entry: op.entry }, null);
    } else if (op.op === "remove") {
      // A rule took a structure off the board (rule 701.5): it is gone from the next day on, and History says where.
      // One placed earlier this same night (`fresh`) has no row to mark, and no id of its own for the line's args.
      if (!op.fresh) stmts.push(env.DB.prepare(`UPDATE structures SET gone_day = ? WHERE game_id = ? AND id = ? AND gone_day IS NULL AND ${open}`).bind(n, game.id, op.structure, ...ob));
      ev("structure_removed", `${entryName(op.entry)} on ${tileOf(op.x, op.y, op.z)} is gone.`, "removed", op.fresh ? { entry: op.entry } : { entry: op.entry, structure: op.structure }, null);
    } else if (op.op === "retile") {
      // A rule gave a charted tile another catalog entry (capability retile): guarded UPDATE, so a retried night changes nothing twice; hills are not touched.
      stmts.push(env.DB.prepare(`UPDATE tiles SET entry_id = ? WHERE game_id = ? AND x = ? AND y = ? AND z = ? AND ${open}`).bind(op.entry, game.id, op.x, op.y, op.z, ...ob));
      ev("tile_retiled", `${tileOf(op.x, op.y, op.z)} became ${entryName(op.entry)}.`, "tileRetiled", { entry: op.entry, from: op.from }, null);
    } else if (op.op === "step") {
      stmts.push(env.DB.prepare(`UPDATE creatures SET x = ?, y = ?, z = ? WHERE game_id = ? AND id = ? AND ${open}`).bind(op.x, op.y, op.z, game.id, op.id, ...ob));
    } else if (op.op === "move") {
      // A rule moved this piece (rule 504.2's guards were checked by the board). It faces the way it moved, as on a player's own move; it does not chart.
      const toRight = (op.x - op.from.x) - (op.y - op.from.y);
      stmts.push(env.DB.prepare(
        `UPDATE players SET x = ?, y = ?, z = ?, mirrored = ? WHERE game_id = ? AND id = ? AND x = ? AND y = ? AND z = ? AND ${open}`,
      ).bind(op.x, op.y, op.z, toRight > 0 ? 1 : toRight < 0 ? 0 : (names.get(op.player)?.mirrored ?? 0), game.id, op.player, op.from.x, op.from.y, op.from.z, ...ob));
      ev("piece_moved", `${pn(op.player)} was moved to ${tileOf(op.x, op.y, op.z)}${op.reason ? ` (${op.reason})` : ""}.`, "moved", { to: { x: op.x, y: op.y, z: op.z }, reason: op.reason }, op.player);
    } else if (op.op === "step_refused") {
      // One History line per blocked creature: the steps it skips after the block say nothing new.
      // A step a rule refused (526.1) says the rule's own reason; a taken tile says so.
      if (op.refused) ev("step_refused", `${entryName(op.entry)} stayed where it was: ${String(op.why).replace(/\.?$/, ".")}`, "step_refused", { creature: op.id, entry: op.entry, to: { x: op.x, y: op.y, z: op.z }, rule: op.rule ?? null, why: op.why }, null);
      else if (!op.why.startsWith("an earlier step")) ev("step_refused", `${entryName(op.entry)} stayed where it was: ${tileOf(op.x, op.y, op.z)} was taken.`, "step_refused", { creature: op.id, entry: op.entry, to: { x: op.x, y: op.y, z: op.z } }, null);
    } else if (op.op === "move_refused") {
      ev("move_refused", `${pn(op.player)} could not be moved to ${tileOf(op.x, op.y, op.z)}: ${op.why}.`, "move_refused", { to: { x: op.x, y: op.y, z: op.z }, why: op.why }, names.has(op.player) ? op.player : null);
    } else if (op.op === "rest") {
      stmts.push(env.DB.prepare(`UPDATE creatures SET rests_night = ? WHERE game_id = ? AND id = ? AND ${open}`).bind(op.night, game.id, op.id, ...ob));
    } else if (op.op === "card") {
      // A rule showed one player a card at night (rule 701.1): a private row, never a History line.
      stmts.push(...cardStatements(env, game, op.player, entryName(op.entry), op.text, { now, night: { open, ob } }));
    } else if (op.op === "newsletter") {
      // A rule owes the day this night opens a newsletter (rule 106.1): one guarded row, no History line; the site writes the issue once the day is open.
      stmts.push(...newsletterStatements(env, game, n + 1, entryName(op.entry), typeof op.rule === "number" ? op.rule : null, { now, night: { open, ob } }));
    } else if (op.op === "heal") {
      // A rule gave a living player hearts back at night (rule 601.4): only if their hearts are still what the board saw, and only while they are living.
      stmts.push(env.DB.prepare(`UPDATE players SET hearts = ? WHERE game_id = ? AND id = ? AND hearts = ? AND dead_day IS NULL AND ${open}`).bind(op.left, game.id, op.player, op.from, ...ob));
      ev("healed", `${pn(op.player)} got ${op.hearts === 1 ? "1 heart" : `${op.hearts} hearts`} back.`, "healed", { hearts: op.hearts, left: op.left }, op.player);
    } else if (op.op === "bite" && op.player) {
      stmts.push(env.DB.prepare(`UPDATE players SET hearts = ? WHERE game_id = ? AND id = ? AND ${open}`).bind(op.left, game.id, op.player, ...ob));
      ev("bit", `${pn(op.player)} was bitten and has ${op.left} of their hearts left.`, "bit", { hearts: op.hearts, left: op.left }, op.player);
    } else if (op.op === "bite") {
      stmts.push(env.DB.prepare(`UPDATE creatures SET hearts = ? WHERE game_id = ? AND id = ? AND ${open}`).bind(op.left, game.id, op.creature, ...ob));
    } else if (op.op === "die") {
      stmts.push(env.DB.prepare(`UPDATE players SET dead_day = ? WHERE game_id = ? AND id = ? AND dead_day IS NULL AND ${open}`).bind(n, game.id, op.player, ...ob));
      ev("died", `${pn(op.player)} died.`, "died", {}, op.player);
    } else if (op.op === "gone") {
      stmts.push(env.DB.prepare(`UPDATE creatures SET gone_day = ? WHERE game_id = ? AND id = ? AND ${open}`).bind(n, game.id, op.id, ...ob));
    } else if (op.op === "rise") {
      stmts.push(env.DB.prepare(`UPDATE players SET ghost_day = ? WHERE game_id = ? AND id = ? AND dead_day IS NOT NULL AND ghost_day IS NULL AND ${open}`).bind(n, game.id, op.player, ...ob));
      ev("rose", `${pn(op.player)} rose as a Ghost.`, "rose", {}, op.player);
    } else if (op.op === "log") {
      // A night rule's own line (Rickshaw 516.2, "told in the night's log"), as the rule wrote it.
      ev("rule_log", op.text, "ruleLog", { rule: op.rule }, null);
    }
  }
  // The board's points (401.2 and every other night rule) count toward the Era like every other point of the night: it is decided once, when the night closes
  // (rule 402.2, closeEraStatements), after the payments its points make possible. A board REPLAYED for a past night (`o.replay`: the moderator route replay-board)
  // runs after that night closed, so its points are checked here, as the board did before the Era moved to the close, unless an Era already ended that night.
  const boardGiven = o.replay ? res.ops.filter((x: any) => x.op === "points").map((x: any) => ({ player: x.player as string, delta: x.delta as number })) : [];
  if (boardGiven.length && !(await env.DB.prepare("SELECT 1 AS x FROM eras WHERE game_id = ? AND ended_day = ?").bind(game.id, n).first())) {
    const before: Record<string, number> = Object.fromEntries(ctx.players.map((p: any) => [p.ref, p.score ?? 0]));
    let champ: any = null;
    try {
      champ = rules.dayEnd(makeContext({ ...base, ...board.snapshot() }), { before, given: boardGiven, enacted: applied }).find((e: any) => names.has(e.player));
    } catch (e: any) {
      skip({ rule: e?.rule ?? 0, stage: "code", message: String(e?.cause?.message ?? e?.message ?? e) });
    }
    if (champ) stmts.push(...(await eraEndStatements(env, game, n, now, champ, before, boardGiven, { sql: open, binds: ob })));
  }
  for (const s of skipped) ev("rule_skipped", `Rule ${s.rule} didn't act tonight: ${s.why}.`, "ruleSkipped", { rule: s.rule, why: s.why }, null);
  if (res.died.length) {
    const after = makeContext({ day: game.day || null, now, settings: ctx.settings, tiles: board.snapshot().tiles ?? tiles, rng: rngOf(env, game, `night ${n} ending`), catalog: ctx.catalog,
      players: res.players.map((p: any) => ({ ...p })), creatures: res.creatures.map((c: any) => ({ id: c.id, entry: c.entry, x: c.x, y: c.y, z: c.z, hearts: c.hearts, resting: false })), structures: res.structures.map((o: any, i: number) => ({ id: i + 1, ...o })), biteRules });
    const end = rules.ending(after, { died: res.died });
    if (end) stmts.push(...endGameStatements(env, game, n, { ending: end.ending, player: end.player, reason: end.reason }, end.player ? names.get(end.player)?.name ?? null : null, now, open, ob));
  }
  stmts.push(env.DB.prepare("UPDATE days SET board_at = ? WHERE game_id = ? AND n = ? AND board_at IS NULL").bind(now, game.id, n));
  return stmts;
}
