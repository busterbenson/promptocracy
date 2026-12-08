// The night simulation's inside half. It runs GAME CODE, so moderator/night-sim.mjs starts it sandboxed (Node's permission model, a scrubbed environment)
// from a staged copy of the engine inside a copy of the game's folder: node_modules/promptocracy/scripts/night-sim-child.mjs.
//   node night-sim-child.mjs <game dir> <state file> <seeds> [seed prefix]
// Prints ONE JSON line: {seeds, rules: {<n>: {fails: [{seed, kind, error}], failSeeds: [..], effects: {<type>: count}, sig: {<seed>: hash}, ops: {<seed>: how many records the board wrote for it}, opsSig: {<seed>: a hash of those records}}}, clean: [seeds], final: {<clean seed>: a hash of the whole night's board result}, empty, fatal?}.
// A rule whose night hook throws, or returns an effect the night or the board refuses, is recorded, taken out of that seed and the seed is run again, so one seed
// names every failing rule, not only the first (rule 602.6: the rest of the night runs as if that rule had done nothing).
import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { NIGHT_KEYS, pick } from "./sim-contexts.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
// The night's context is made from the Worker's own option keys (NIGHT_KEYS: moderator/sim-contexts.mjs, held against src/engine/host.ts by moderator/supervisor.test.mjs),
// so the simulation cannot hand a rule a context the Worker does not, nor leave out one the Worker does.
const eng = (f) => import(pathToFileURL(join(HERE, "..", "src", f)).href);
const [gameDir, stateFile, seedsArg, prefix = "sim"] = process.argv.slice(2);
const out = { seeds: Number(seedsArg) || 50, rules: {}, clean: [], final: {}, nightRules: [] };
const say = () => { console.log(JSON.stringify(out)); };

try {
  const hooks = await eng("engine/hooks.js"), bn = await eng("engine/board-night.js"), catLib = await eng("lib/catalog.js"), settingsLib = await eng("lib/settings.js");
  const state = JSON.parse(readFileSync(stateFile, "utf8"));
  const files = readdirSync(join(gameDir, "rules")).filter((f) => /^\d+\.ts$/.test(f)).sort((a, b) => parseInt(a) - parseInt(b));
  const modules = [], exported = [];
  for (const f of files) {
    const ns = await import(pathToFileURL(join(gameDir, "rules", f)).href);
    modules.push(ns.default);
    if (ns.attributes !== undefined || ns.required !== undefined) exported.push(JSON.parse(JSON.stringify({ rule: Number(f.slice(0, -3)), attributes: ns.attributes, required: ns.required })));
  }
  const built = catLib.buildRegistry(exported);
  if ("errors" in built) throw new Error(`the catalog's attributes failed: ${built.errors.join("; ")}`);
  let raw = [];
  try { raw = JSON.parse(readFileSync(join(gameDir, "catalog.json"), "utf8")); } catch { /* a game with no catalog has no entries */ }
  const read = catLib.readCatalog(raw, built);
  if ("errors" in read) throw new Error(`catalog.json: ${read.errors.join("; ")}`);
  const catalog = read.entries.map((e) => ({ ...e, requester: state.requesters?.[e.madeBy] ?? null, drawings: Array.isArray(e.art?.saved) ? e.art.saved.length : 0 }));
  const settings = settingsLib.getSettings(JSON.parse(readFileSync(join(gameDir, "settings.json"), "utf8")));
  out.nightRules = modules.filter((m) => typeof m?.night === "function" || typeof m?.nightAfter === "function").map((m) => m.rule);   // a rule with a night hook, a nightAfter hook (capability night-after) or both
  const NIGHT_HOOKS = ["night", "nightAfter"], nightHandlers = modules.reduce((n, m) => n + NIGHT_HOOKS.filter((h) => typeof m?.[h] === "function").length, 0);
  for (const n of out.nightRules) out.rules[n] = { fails: [], failSeeds: [], effects: {}, sig: {}, ops: {}, opsSig: {} };
  const night = (o) => hooks.makeContext(pick(NIGHT_KEYS, o));
  const sigOf = (list) => createHash("sha1").update(JSON.stringify(list)).digest("hex").slice(0, 10);
  out.empty = sigOf([]);   // what "the rule did nothing" looks like in `sig`
  const day = state.day ?? 1;
  // What was built tonight is placed first (rule 701.5; the host's placeBuilt): the creature and structure entries of this day that have never had a row, in a game
  // whose rulebook has 701.5. `hadEntries` comes with the exact state; a public one only knows what stands on the board now.
  const placement = await eng("engine/capabilities/placement.js");
  const placementOn = /^\*\*701\.5\*\*/m.test(readFileSync(join(gameDir, "RULES.md"), "utf8"));   // the host's placementOn: the rulebook has clause 701.5
  const had = new Set(state.hadEntries ?? [...state.creatures.map((c) => c.entry), ...state.structures.map((o) => o.entry)]);
  const fresh = placementOn ? catalog.filter((e) => (e.kind === "creature" || e.kind === "structure") && e.day === day && !had.has(e.id)) : [];
  out.placedTonight = fresh.map((e) => e.id);

  for (let s = 0; s < out.seeds; s++) {
    const skipped = new Map();   // rule -> the night hooks of it that failed on this seed (the host skips one hook call at a time: a rule whose night fails still runs its nightAfter)
    for (let round = 0; round <= nightHandlers; round++) {
      const rules = hooks.assembleRules(modules.map((m) => { const gone = skipped.get(m.rule); if (!gone) return m; const rest = { ...m }; for (const h of gone) delete rest[h]; return rest; }));
      const tiles = hooks.makeTiles(state.tiles);
      const base = { day, now: state.now ?? "2026-01-01T08:00:00.000Z", settings, catalog, tiles, rng: hooks.seededRng(`${prefix}-${s}`), biteRules: modules, eraEnded: state.eraEnded ?? null, era: state.era ?? null,
        leftToday: state.leftToday ?? [], today: state.today ?? undefined, visits: state.visits ?? [], firstFinders: state.firstFinders ?? {}, itemNames: state.itemNames ?? {} };
      const players = () => state.players.map((p) => ({ ...p, items: { ...(p.items ?? {}) } }));
      const nextId = state.nextCreatureId ?? 100000;
      const placed = fresh.length ? placement.choosePlacements({ entries: fresh, ask: (e) => rules.placement(night({ ...base, players: players(), creatures: state.creatures, structures: state.structures }), e),
        ctx: night({ ...base, players: players(), creatures: state.creatures, structures: state.structures }), nextId }) : { effects: [], creatures: [], structures: [] };
      const ctx = night({ ...base, spells: state.spells ?? [], players: players(), creatures: [...state.creatures, ...placed.creatures], structures: [...state.structures, ...placed.structures], nextCreatureId: nextId + placed.creatures.length });
      // n is the night being simulated, the same number the context carries: nightBoardStatements gives both the day that is ending (the game's day moves on only
      // when the next day opens), so a death or a spell of this night is dated as the real night dates it.
      const board = bn.createBoard({ n: day, tiles, catalog, nextId, structures: state.structures, granted: state.granted ?? [], maxHearts: settings["hearts.start"] ?? 3, spells: state.spells ?? [],
        stepGuard: rules.implementers("stepAllowed").length ? (c, to, snap) => { const sctx = night({ ...base, ...snap }); const cr = sctx.creatures.find((k) => k.id === c.id); return cr ? rules.stepAllowed(sctx, cr, to) : null; } : null,
        players: players(), creatures: state.creatures.map((c) => ({ restsNight: null, ...c })) });
      const seen = new Map(), wrote = new Map();   // per rule: the effects it returned, and how many records the board wrote for them (ops)
      let current = null;
      try {
        board.apply(placed.effects);
        rules.night(ctx, { applied: state.applied ?? [] }, (effects, rule, hook) => {
          current = rule;
          const had = board.result().ops.length;
          try { board.apply(effects); } catch (e) { e.refusedBy = rule; e.refusedHook = hook; throw e; }
          // A rule with both hooks is called twice: what it did in both passes is what the fix guard compares.
          seen.set(rule, [...(seen.get(rule) ?? []), ...effects.map(({ rule: _r, ...e }) => e)]); wrote.set(rule, [...(wrote.get(rule) ?? []), ...board.result().ops.slice(had)]);
          return night({ ...base, ...board.snapshot() });
        });
        const final = board.result();
        // A clean pass for the rules still in: their effects on this seed are what the fix guard compares.
        for (const n of out.nightRules) {
          if (skipped.has(n)) continue;
          const list = seen.get(n) ?? [];
          out.rules[n].sig[s] = sigOf(list); out.rules[n].ops[s] = (wrote.get(n) ?? []).length; out.rules[n].opsSig[s] = sigOf(wrote.get(n) ?? []);
          for (const e of list) out.rules[n].effects[e.type] = (out.rules[n].effects[e.type] ?? 0) + 1;
        }
        if (!skipped.size) { out.clean.push(s); out.final[s] = sigOf(final); }
        break;
      } catch (e) {
        // Whose failure: a RuleError names its rule (the hook threw, or the night refused an effect it returned); a board refusal is the rule being applied.
        const rule = e?.refusedBy ?? (e?.name === "RuleError" && NIGHT_HOOKS.includes(e.hook) ? e.rule : null), hook = e?.refusedBy !== undefined ? e.refusedHook : e?.hook;
        if (rule === null || skipped.get(rule)?.has(hook) || !out.rules[rule]) throw new Error(`seed ${s}: the night failed outside a rule's night hook: ${String(e?.message || e).slice(0, 300)}${current ? ` (after rule ${current})` : ""}`);
        const kind = e?.refusedBy ? "refused_by_board" : /can't be used at night|can't be returned by/.test(String(e?.cause?.message ?? "")) ? "refused_effect" : "threw";
        const r = out.rules[rule];
        if (!r.failSeeds.includes(s)) r.failSeeds.push(s);   // a rule whose night and nightAfter both fail on a seed is one failing seed
        if (r.fails.length < 5) r.fails.push({ seed: s, kind, error: String(e?.message || e).slice(0, 400) });
        skipped.set(rule, new Set([...(skipped.get(rule) ?? []), hook]));
      }
    }
  }
} catch (e) {
  out.fatal = String(e?.stack || e?.message || e).slice(0, 1500);
}
say();
