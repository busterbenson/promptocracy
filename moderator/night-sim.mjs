#!/usr/bin/env node
// The night, simulated (rules 602.6, 107.4): a game's rules as they stand in a folder, run through the platform's own night engine (createBoard, the rules' night hooks
// in rule order) against a board, once per seed. It answers, BEFORE the night: would any rule throw or return an effect the night refuses, on any draw? And after it:
// did each rule's night hook do anything on the live board? It writes nothing anywhere: the board is a document (the "night state"), the game folder is copied, and the
// game's code runs sandboxed like the bundler's own check (scripts/bundle-games.mjs runSandboxed). The audit of 2026-12-02 (night 8's board never ran) did this by hand.
//
//   node moderator/night-sim.mjs --game <folder> --state <file.json> | --slug <slug> [--api https://promptocracy.us] [--seeds 200] [--json]
//
// The night state: {day, players: [{ref, color, score, x, y, z, hearts, state, deadDay, items: {entry: count}}], creatures: [{id, entry, x, y, z, hearts, resting, items}],
// structures: [{id, entry, x, y, z, w, h}], tiles: [{x, y, z, entry}], requesters: {"W4": ref}, eraEnded, leftToday, today, spells, firstFinders, itemNames, granted,
// nextCreatureId, applied, hadEntries, approx: [what this state leaves out]}. `stateFromModerator` reads the exact one from the moderator's read-only route (nothing left out). `stateFromPublic` builds it from the site's public pages (plain GETs): the board is exact; what only
// the database holds (who left which tile today, today's gives, spells, first finders, once-grants already given) is empty and named in `approx`.
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { runSandboxed, stageEngine } from "../scripts/bundle-games.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, "..");

/** What a public-pages state cannot know. @rule 107.4 */
export const PUBLIC_APPROX = Object.freeze(["era (the Era in play)", "leftToday (who left which tile today)", "visits (every own move onto a tile, all days)", "today (today's gives, pickups and moves)", "spells", "firstFinders", "itemNames", "granted (once-grants already given)", "joinedDay (the day each player joined: the public pages do not carry it, so a rule that reads it sees none)", "acquired (the day each held unit came: the public pages do not carry it, so a rule that reads it sees none)", "applied (tonight's enacted proposals)", "built entries placed tonight", "requesters of commissions past the first page of /api/tickets"]);

/** The night state from the site's public pages. Read-only: three GETs. @rule 107.4 */
export async function stateFromPublic({ api = "https://promptocracy.us", slug, fetchImpl = fetch }) {
  const get = async (p) => {
    const r = await fetchImpl(`${api.replace(/\/+$/, "")}/${slug}/api/${p}`, { signal: AbortSignal.timeout(20_000) });
    if (r.status !== 200) throw new Error(`${p} answered ${r.status}`);
    return r.json();
  };
  const [board, game, tickets] = await Promise.all([get("board"), get("game"), get("tickets").catch(() => ({ tickets: [] }))]);
  return stateFromPages({ board, game, tickets });
}

/**
 * The night state exactly as the night's board would read it now: the moderator's read-only route (GET moderator/night-state; src/engine/host.ts nightState, the same loader
 * the night uses). Nothing is approximated: who left which tile today, today's gives, spells, first finders, names, once-grants and tonight's enacted proposals are the
 * database's. Throws when the route does not answer 200 with a state. @rule 107.4
 */
export async function stateFromModerator({ api = "https://promptocracy.us", slug, token, fetchImpl = fetch }) {
  const r = await fetchImpl(`${api.replace(/\/+$/, "")}/${slug}/api/moderator/night-state`, { headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(20_000) });
  if (r.status !== 200) throw new Error(`night-state answered ${r.status}`);
  const s = await r.json();
  if (!s || !Array.isArray(s.players) || !Array.isArray(s.tiles) || !Array.isArray(s.creatures)) throw new Error("night-state did not answer a night state");
  return { ...s, source: "moderator", approx: [] };
}

/**
 * The best night state there is: the exact one with a moderator token, else (no token, an older Worker without the route, an error) the public pages', whose `approx`
 * then also says why the exact one was not used. @rule 107.4
 */
export async function nightStateFor({ api, slug, token, fetchImpl }) {
  if (!token) return stateFromPublic({ api, slug, fetchImpl });
  try { return await stateFromModerator({ api, slug, token, fetchImpl }); }
  catch (e) { const s = await stateFromPublic({ api, slug, fetchImpl }); return { ...s, approx: [`the exact night state could not be read (${String(e?.message || e).slice(0, 120)})`, ...s.approx] }; }
}

/** The same, from the three pages already read. @rule 107.4 */
export function stateFromPages({ board, game, tickets = { tickets: [] } }) {
  const held = Object.fromEntries((game.players ?? []).map((p) => [p.name, Object.fromEntries((p.items ?? []).map((i) => [i.entry, i.count]))]));
  const nameOf = (by) => (by && typeof by === "object" ? by.name ?? null : by ?? null);
  return {
    source: "public", approx: [...PUBLIC_APPROX], day: Number(game.game?.day ?? board.game?.day) || 1,
    players: (board.pieces ?? []).map((p) => ({ ref: p.name, color: p.color?.key ?? null, score: p.score ?? 0, x: p.at.x, y: p.at.y, z: p.at.z, hearts: p.hearts, state: p.state, deadDay: p.dead_day ?? null, items: held[p.name] ?? {} })),
    creatures: (board.creatures ?? []).map((c) => ({ id: c.id, entry: c.entry, x: c.at.x, y: c.at.y, z: c.at.z, hearts: c.hearts, resting: !!c.resting, items: Object.fromEntries((c.items ?? []).map((i) => [i.entry, i.count])) })),
    structures: (board.structures ?? []).map((s) => ({ id: s.id, entry: s.entry, x: s.at.x, y: s.at.y, z: s.at.z, w: s.w, h: s.h, variant: s.variant ?? null })),
    tiles: (board.tiles ?? []).map((t) => ({ x: t.x, y: t.y, z: t.z, entry: t.entry ?? null, hills: t.hills ?? null })),
    requesters: Object.fromEntries((tickets.tickets ?? []).filter((t) => t.number && nameOf(t.by)).map((t) => [`W${t.number}`, nameOf(t.by)])),
    eraEnded: null, era: null, leftToday: [], visits: [], spells: [], firstFinders: {}, itemNames: {}, granted: [], applied: [],
    nextCreatureId: Math.max(0, ...(board.creatures ?? []).map((c) => Number(c.id) || 0)) + 1000,
  };
}

/**
 * Runs the night `seeds` times on `state` with the rules in `gameDir`. Returns the child's report (see night-sim-child.mjs) plus `failing`: [{rule, seeds, kind, error}],
 * worst first. A game that cannot even load (a module that throws on import, a catalog the registry refuses) is `{fatal}`. @rule 107.4, 602.6
 */
export function simNight({ gameDir, state, seeds = 200, prefix = "sim", timeoutMs = 240_000 }) {
  const copy = realpathSync(mkdtempSync(join(tmpdir(), "night-sim-")));   // the permission model compares real paths (macOS /var is /private/var)
  try {
    for (const name of readdirSync(gameDir)) if (name !== ".git" && name !== "node_modules") cpSync(join(gameDir, name), join(copy, name), { recursive: true });
    const staged = stageEngine(copy);
    cpSync(join(ROOT, "src", "engine", "board-night.js"), join(staged, "src", "engine", "board-night.js"));
    for (const f of ["night-sim-child.mjs", "sim-contexts.mjs"]) cpSync(join(HERE, f), join(staged, "scripts", f));
    mkdirSync(join(copy, ".sim"), { recursive: true });
    const stateFile = join(copy, ".sim", "state.json");
    writeFileSync(stateFile, JSON.stringify(state));
    const r = runSandboxed([join(staged, "scripts", "night-sim-child.mjs"), copy, stateFile, String(seeds), prefix], copy, "night-sim", { timeout: timeoutMs });
    let rep;
    try { rep = JSON.parse(r.stdout.trim().split("\n").pop()); } catch { return { fatal: `the simulation did not run: ${r.out.slice(-1200)}`, failing: [], rules: {}, clean: [], seeds }; }
    rep.failing = Object.entries(rep.rules ?? {}).filter(([, v]) => v.failSeeds.length).map(([n, v]) => ({ rule: Number(n), seeds: v.failSeeds.length, kind: v.fails[0]?.kind ?? "threw", error: v.fails[0]?.error ?? "" }))
      .sort((a, b) => b.seeds - a.seeds || a.rule - b.rule);
    return rep;
  } finally {
    if (copy.startsWith(realpathSync(tmpdir()))) rmSync(copy, { recursive: true, force: true });
  }
}

/**
 * "Can it fire?" for the rules a PLAYER triggers (rule 107.8): each of `rules`' action hooks (actionAllowed, afterAction, giveItem, giveCreature ...) is asked about the
 * actions a player could take on the board in `state` (moderator/action-sim-child.mjs lists them), in the context the Worker gives that hook. Returns the child's report:
 * {trials, rules: {<n>: {hooks: {<hook>: {tried, refused, allowed, acted, threw, samples}}}}} or {fatal}. Game code runs sandboxed, as in simNight. @rule 107.8
 */
export function simActions({ gameDir, state, rules = "all", timeoutMs = 240_000 }) {
  const copy = realpathSync(mkdtempSync(join(tmpdir(), "action-sim-")));
  try {
    for (const name of readdirSync(gameDir)) if (name !== ".git" && name !== "node_modules") cpSync(join(gameDir, name), join(copy, name), { recursive: true });
    const staged = stageEngine(copy);
    for (const f of ["action-sim-child.mjs", "sim-contexts.mjs"]) cpSync(join(HERE, f), join(staged, "scripts", f));
    mkdirSync(join(copy, ".sim"), { recursive: true });
    const stateFile = join(copy, ".sim", "state.json");
    writeFileSync(stateFile, JSON.stringify(state));
    const r = runSandboxed([join(staged, "scripts", "action-sim-child.mjs"), copy, stateFile, Array.isArray(rules) ? rules.join(",") || "none" : String(rules)], copy, "action-sim", { timeout: timeoutMs });
    try { return JSON.parse(r.stdout.trim().split("\n").pop()); } catch { return { fatal: `the action simulation did not run: ${r.out.slice(-1200)}`, rules: {}, trials: 0 }; }
  } finally {
    if (copy.startsWith(realpathSync(tmpdir()))) rmSync(copy, { recursive: true, force: true });
  }
}

/**
 * One rule's answer from simActions, as a verdict: {fires: true | false | null, line}. A hook that throws on any simulated action is a NO (a player would get "A rule
 * could not be checked"). Otherwise it fires when some hook refused, allowed or acted at least once; `null` (not seen) when none of the actions tried made it speak.
 * @rule 107.8
 */
export function actionVerdict(rec, trials = 0) {
  const hs = Object.entries(rec?.hooks ?? {});
  if (!hs.length) return { fires: null, line: "it has no action hook" };
  const threw = hs.filter(([, h]) => h.threw.length);
  if (threw.length) return { fires: false, line: `NO: its ${threw[0][0]} hook throws when ${threw[0][1].threw[0].what}: ${threw[0][1].threw[0].error}` };
  const spoke = hs.flatMap(([name, h]) => h.samples.map((s) => ({ name, ...s })));
  const tried = hs.reduce((n, [, h]) => n + h.tried, 0), untried = hs.filter(([, h]) => !h.tried).map(([n]) => n);
  if (!spoke.length) return { fires: null, line: `not seen: none of the ${tried} simulated player actions made it speak on the live board (${hs.map(([n]) => n).join(", ")})${untried.length ? `; the board has nothing to try ${untried.join(", ")} on` : ""}` };
  // One answer of each sort, the rule's doing first (an effect, an allowance), then a refusal: both are the rule working.
  const say = (x) => `when ${x.what}, its ${x.name} hook ${x.kind === "refused" ? `refused ("${x.answer}")` : x.kind === "acted" ? `acted (${x.answer})` : "allowed it"}`;
  const did = spoke.find((s) => s.kind === "acted") ?? spoke.find((s) => s.kind === "allowed"), no = spoke.find((s) => s.kind === "refused");
  return { fires: true, line: `yes: ${[did, no].filter(Boolean).map(say).join("; and ")}` };
}

/** One line per failing rule, for a log or a report. @rule 107.4 */
export function simSummary(rep) {
  if (rep.fatal) return `the game does not load: ${rep.fatal.split("\n")[0].slice(0, 300)}`;
  if (!rep.failing.length) return `${rep.seeds} seeds, ${rep.nightRules.length} night rules, none failed`;
  return rep.failing.map((f) => `rule ${f.rule} fails in ${f.seeds} of ${rep.seeds} seeds (${f.kind}): ${f.error}`).join("\n");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  const opt = (k, d = null) => (args.includes(k) ? args[args.indexOf(k) + 1] : d);
  const gameDir = opt("--game");
  if (!gameDir || (!opt("--state") && !opt("--slug"))) { console.error("usage: night-sim.mjs --game <folder> (--state <file.json> | --slug <slug> [--api URL]) [--seeds 200] [--json]"); process.exit(2); }
  const state = opt("--state") ? JSON.parse(readFileSync(opt("--state"), "utf8")) : await stateFromPublic({ api: opt("--api", "https://promptocracy.us"), slug: opt("--slug") });
  if (opt("--save-state")) writeFileSync(opt("--save-state"), JSON.stringify(state));
  const rep = simNight({ gameDir, state, seeds: Number(opt("--seeds", 200)) });
  if (args.includes("--json")) console.log(JSON.stringify({ ...rep, rules: Object.fromEntries(Object.entries(rep.rules ?? {}).map(([n, v]) => [n, { fails: v.fails, failSeeds: v.failSeeds.length, effects: v.effects }])) }, null, 1));
  else console.log(simSummary(rep));
  process.exit(rep.fatal || rep.failing.length ? 1 : 0);
}
