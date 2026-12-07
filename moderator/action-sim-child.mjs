// The action simulation's inside half (rule 107.8: "can it fire?" for a rule a PLAYER triggers). It runs GAME CODE, so moderator/night-sim.mjs starts it sandboxed,
// like the night simulation's child:   node action-sim-child.mjs <game dir> <state file> <rule numbers, comma separated, or "all">
// For each rule's action hooks (actionAllowed, afterAction, giveItem, giveCreature, strikeCreature, strikePlayer, useItem, giveHeart, nameItem, writeSpell, postNote, championChange) it tries the actions a
// player could take against the board in the state file: a move onto every neighbouring tile and onto one tile of every tile entry, structure and creature (also right
// after a piece left that tile, with the turn's move already used, and holding one of every item); every item given to another player and to every kind of creature
// (holding it, standing next to the creature); a heart to a dead player; naming and spell-writing with every item; a note and a comment; the turn guard's kinds. Each
// hook gets the context the Worker gives it (moderator/sim-contexts.mjs: the board context, or the light one for notes, the turn guard and the Champion's powers).
// Prints ONE JSON line: {trials, rules: {<n>: {hooks: {<hook>: {tried, refused, allowed, acted, threw: [{what, error}], samples: [{what, answer}]}}}}, fatal?}.
// Nothing is written anywhere and no trial changes the state: a hook only answers.
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { BOARD_KEYS, LIGHT_KEYS, pick } from "./sim-contexts.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const eng = (f) => import(pathToFileURL(join(HERE, "..", "src", f)).href);
const [gameDir, stateFile, rulesArg = "all"] = process.argv.slice(2);
const out = { trials: 0, rules: {} };
const VETO = ["actionAllowed"], OPT_IN = ["giveHeart", "championChange"], ANSWER = ["giveItem", "giveCreature", "strikeCreature", "strikePlayer", "structureAction", "useItem", "nameItem", "writeSpell", "postNote"];
const ACTION_HOOKS = [...VETO, "afterAction", ...OPT_IN, ...ANSWER];

try {
  const hooks = await eng("engine/hooks.js"), catLib = await eng("lib/catalog.js"), settingsLib = await eng("lib/settings.js");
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
  // the catalog as the Worker's contexts carry it (host.ts catalogOf): id, kind, name, madeBy, requester, attrs
  const catalog = read.entries.map((e) => ({ id: e.id, kind: e.kind, name: e.name ?? null, madeBy: e.madeBy ?? null, requester: state.requesters?.[e.madeBy] ?? null, attrs: e.attrs ?? {} }));
  const settings = settingsLib.getSettings(JSON.parse(readFileSync(join(gameDir, "settings.json"), "utf8")));
  const want = rulesArg === "all" ? null : new Set(rulesArg.split(",").map(Number));
  const mods = modules.filter((m) => (!want || want.has(m.rule)) && ACTION_HOOKS.some((h) => typeof m[h] === "function"));
  const day = state.day ?? 1, now = state.now ?? "2026-01-01T20:00:00.000Z";
  const tiles = hooks.makeTiles(state.tiles);
  const today0 = state.today ?? { gives: [], pickups: [], moves: [] }, left0 = state.leftToday ?? [];
  const turn0 = { round: state.round ?? 1, turn: state.turn ?? 1, moved: false, gave: false, given: [] };
  const items = catalog.filter((e) => e.kind === "item"), allItems = Object.fromEntries(items.map((e) => [e.id, 1]));
  const clone = (p) => ({ ...p, items: { ...(p.items ?? {}) } });
  /** The board context, as boardContext makes it; `o` changes the players, the creatures, the day's record or the turn for one trial. */
  const boardCtx = (o = {}) => hooks.makeContext(pick(BOARD_KEYS, { day, now, settings, players: (o.players ?? state.players).map(clone), leftToday: o.leftToday ?? left0, today: o.today ?? today0,
    era: state.era ?? null, visits: state.visits ?? [], firstFinders: state.firstFinders ?? {}, itemNames: state.itemNames ?? {}, spells: state.spells ?? [], creatures: o.creatures ?? state.creatures, structures: state.structures, catalog, tiles, turn: o.turn ?? turn0,
    rng: hooks.seededRng("actions"), biteRules: modules }));
  /** The light context, as lightContext makes it: no board, and only the acting player. */
  const lightCtx = (me, turn = turn0) => hooks.makeContext(pick(LIGHT_KEYS, { day, now, settings, turn, players: me ? [clone(me)] : [], catalog }));
  const withMe = (p, change) => state.players.map((q) => (q.ref === p.ref ? { ...q, ...change(q) } : q));
  const at = (t) => `${t.x},${t.y},${t.z}`;
  const charted = (x, y, z) => tiles.has(x, y, z);
  const around = (t) => [-1, 0, 1].flatMap((dx) => [-1, 0, 1].map((dy) => ({ x: t.x + dx, y: t.y + dy, z: t.z }))).filter((n) => (n.x !== t.x || n.y !== t.y) && charted(n.x, n.y, n.z));
  const firstBy = (list, key) => [...new Map(list.map((x) => [key(x), x]).reverse()).values()].reverse();

  const trials = [];   // {hook, ctx: () => ctx, args, what}
  const add = (hook, ctx, args, what) => trials.push({ hook, ctx, args, what });
  const living = state.players.filter((p) => p.state === "living").slice(0, 8), dead = state.players.filter((p) => p.state !== "living");
  const entryTiles = firstBy(state.tiles.filter((t) => t.entry), (t) => t.entry), creatureKinds = firstBy(state.creatures, (c) => c.entry).slice(0, 24), structureKinds = firstBy(state.structures, (o) => o.entry);
  for (const p of living) {
    const actor = { ref: p.ref }, others = state.players.filter((q) => q.ref !== p.ref && q.state === "living").slice(0, 3);
    const lazy = (o) => { let c; return () => (c ??= boardCtx(o)); };
    // ---- moves
    const targets = firstBy([...around(p), ...entryTiles.map((t) => ({ x: t.x, y: t.y, z: t.z, of: t.entry })), ...structureKinds.map((o) => ({ x: o.x, y: o.y, z: o.z, of: o.entry })), ...creatureKinds.map((c) => ({ x: c.x, y: c.y, z: c.z, of: c.entry }))], at)
      .map((t) => ({ ...t, of: t.of ?? tiles.get(t.x, t.y, t.z)?.entry ?? null }));
    const holding = withMe(p, (q) => ({ items: { ...allItems, ...(q.items ?? {}) } }));
    for (const t of targets) {
      const action = { kind: "move", to: { x: t.x, y: t.y, z: t.z } }, name = `${p.ref} moves onto ${at(t)}${t.of ? ` (${t.of})` : ""}`;
      const variants = [["", {}], [" right after a piece left that tile today", { leftToday: [...left0, { x: t.x, y: t.y, z: t.z, player: p.ref }], today: { ...today0, moves: [...(today0.moves ?? []), { player: p.ref, from: { x: t.x, y: t.y, z: t.z } }] } }],
        [" with this turn's move already used", { turn: { ...turn0, moved: true } }], [" holding one of every item", { players: holding }]];
      for (const [w, o] of variants) { const c = lazy(o); for (const h of ["actionAllowed", "afterAction"]) add(h, c, [actor, action], name + w); }
    }
    // ---- an item to another player, to a creature; naming it; writing a spell with it
    for (const it of items) {
      const have = lazy({ players: withMe(p, (q) => ({ items: { ...(q.items ?? {}), [it.id]: Math.max(1, q.items?.[it.id] ?? 0) } })) }), plain = lazy({});
      for (const q of others) for (const [w, c] of [["", plain], [" (holding it)", have]]) {
        const action = { kind: "give_item", target: q.ref, entry: it.id }, name = `${p.ref} gives ${it.name ?? it.id} (${it.id}) to ${q.ref}${w}`;
        add("actionAllowed", c, [actor, action], name); add("giveItem", c, [actor, q.ref, it.id], name);
      }
      for (const cr of creatureKinds) {
        const beside = around(cr)[0] ?? { x: cr.x, y: cr.y, z: cr.z };
        const near = lazy({ players: withMe(p, (q) => ({ ...beside, items: { ...(q.items ?? {}), [it.id]: Math.max(1, q.items?.[it.id] ?? 0) } })) });
        for (const [w, c] of [[" (holding it)", have], [" (holding it, standing next to it)", near]]) {
          const action = { kind: "give_creature", creature: cr.id, entry: it.id }, name = `${p.ref} gives ${it.name ?? it.id} (${it.id}) to the ${cr.entry} at ${at(cr)}${w}`;
          add("actionAllowed", c, [actor, action], name); add("giveCreature", c, [actor, cr.id, it.id], name); add("afterAction", c, [actor, action], name);
        }
      }
      for (const [w, c] of [["", plain], [" (holding it)", have]]) { add("nameItem", c, [actor, it.id], `${p.ref} names ${it.name ?? it.id} (${it.id})${w}`); add("writeSpell", c, [actor, it.id], `${p.ref} writes a spell with ${it.name ?? it.id} (${it.id})${w}`); }
    }
    // ---- a strike on each kind of creature (capability creature-strike): from where the player stands, and from next to it, with the creature on its last heart too
    for (const cr of creatureKinds) {
      const beside = around(cr)[0] ?? { x: cr.x, y: cr.y, z: cr.z };
      const near = lazy({ players: withMe(p, () => ({ ...beside })) });
      const last = lazy({ players: withMe(p, () => ({ ...beside })), creatures: state.creatures.map((x) => (x.id === cr.id && typeof x.hearts === "number" ? { ...x, hearts: 1 } : x)) });
      for (const [w, c] of [["", lazy({})], [" (standing next to it)", near], [" (standing next to it, on its last heart)", last]]) {
        const action = { kind: "strike", creature: cr.id }, name = `${p.ref} strikes the ${cr.entry} at ${at(cr)}${w}`;
        add("actionAllowed", c, [actor, action], name); add("strikeCreature", c, [actor, cr.id], name); add("afterAction", c, [actor, action], name);
      }
    }
    // ---- using up each item (capability item-use): without holding it, holding one acquired long ago, and holding one acquired today (a rule may let a unit be used only from the day after)
    for (const it of items) {
      const held = (days) => lazy({ players: withMe(p, (q) => ({ items: { ...(q.items ?? {}), [it.id]: 1 }, acquired: { ...(q.acquired ?? {}), [it.id]: [days] } })) });
      for (const [w, c] of [["", lazy({})], [" (holding one it got on day 0)", held(0)], [" (holding one it got today)", held(day)]]) {
        const action = { kind: "use_item", entry: it.id }, name = `${p.ref} uses ${it.name ?? it.id} (${it.id})${w}`;
        add("actionAllowed", c, [actor, action], name); add("useItem", c, [actor, it.id], name); add("afterAction", c, [actor, action], name);
      }
    }
    // ---- a strike on another player (capability player-strike): from where the player stands, from next to them, and from next to them on their last heart, and once the player has struck today
    for (const q of others) {
      const beside = around(q)[0] ?? { x: q.x, y: q.y, z: q.z };
      const near = lazy({ players: withMe(p, () => ({ ...beside })) });
      const last = lazy({ players: state.players.map((x) => (x.ref === p.ref ? { ...x, ...beside } : x.ref === q.ref ? { ...x, hearts: 1 } : x)) });
      const again = lazy({ players: withMe(p, () => ({ ...beside })), today: { ...today0, strikes: [...(today0.strikes ?? []), { striker: p.ref, to: { player: q.ref } }] } });
      for (const [w, c] of [["", lazy({})], [" (standing next to them)", near], [" (standing next to them, on their last heart)", last], [" (standing next to them, having struck today)", again]]) {
        const action = { kind: "strike_player", target: q.ref }, name = `${p.ref} strikes ${q.ref}${w}`;
        add("actionAllowed", c, [actor, action], name); add("strikePlayer", c, [actor, q.ref], name); add("afterAction", c, [actor, action], name);
      }
    }
    // ---- acting on a structure (capability structure-action): each verb the game's structureVerbs rules offer on it, from where the player stands and from next to it
    for (const s of structureKinds.slice(0, 12)) {
      const beside = around({ x: s.x, y: s.y, z: s.z })[0] ?? { x: s.x, y: s.y, z: s.z };
      const near = lazy({ players: withMe(p, () => ({ ...beside })) });
      let verbs = [];
      try { const vc = boardCtx({}); for (const m of modules) if (typeof m.structureVerbs === "function") for (const v of m.structureVerbs(vc, vc.structures.find((o) => o.id === s.id) ?? s) ?? []) if (!verbs.includes(v)) verbs.push(v); } catch { /* a throwing structureVerbs is reported by the night check, not here */ }
      for (const verb of verbs.slice(0, 4)) for (const [w, c] of [["", lazy({})], [" (standing next to it)", near]]) {
        const action = { kind: "structure_action", structure: s.id, verb }, name = `${p.ref} chooses to ${verb} the ${s.entry} at ${at(s)}${w}`;
        add("actionAllowed", c, [actor, action], name); add("structureAction", c, [actor, { ...s }, verb], name); add("afterAction", c, [actor, action], name);
      }
    }
    // ---- a heart to a dead player (one of the others counted as dead when nobody is)
    const fallen = dead.length ? dead.slice(0, 2).map((d) => [d, lazy({})]) : others.slice(0, 1).map((q) => [q, lazy({ players: state.players.map((x) => (x.ref === q.ref ? { ...x, state: "dead", hearts: 0, deadDay: day } : x)) })]);
    for (const [d, c] of fallen) { add("giveHeart", c, [actor, d.ref], `${p.ref} gives a heart to ${d.ref} (dead)`); add("actionAllowed", c, [actor, { kind: "give_heart", target: d.ref }], `${p.ref} gives a heart to ${d.ref} (dead)`); }
    // ---- the light context: the turn guard, notes, the Champion's powers
    for (const [w, turn] of [["", turn0], [" with this turn's move already used", { ...turn0, moved: true }], [" having given today", { ...turn0, gave: true }]]) {
      let c; const light = () => (c ??= lightCtx(p, turn));
      for (const kind of hooks.ACTION_KINDS) add("actionAllowed", light, [actor, { kind }], `${p.ref} asks to ${kind.replace("_", " ")}${w} (the turn guard)`);
    }
    let lc; const light = () => (lc ??= lightCtx(p));
    add("postNote", light, [actor, { kind: "note" }], `${p.ref} posts a note`);
    if (others[0]) add("postNote", light, [actor, { kind: "comment", note: 1, to: others[0].ref }], `${p.ref} comments on a note of ${others[0].ref}`);
    let bare; const none = () => (bare ??= lightCtx(null));
    for (const power of ["change", "name"]) add("championChange", none, [actor, power], `${p.ref}, as Champion, asks to ${power === "change" ? "make the Champion's change" : "name the Era"}`);
  }
  out.trials = trials.length;

  const short = (v) => { try { return JSON.stringify(v).slice(0, 200); } catch { return String(v).slice(0, 200); } };
  for (const m of mods) {
    const rec = (out.rules[m.rule] = { hooks: {} });
    for (const h of ACTION_HOOKS) {
      if (typeof m[h] !== "function") continue;
      const r = (rec.hooks[h] = { tried: 0, refused: 0, allowed: 0, acted: 0, threw: [], samples: [] });
      const sample = (kind, what, answer) => { if (!r.samples.some((s) => s.kind === kind)) r.samples.push({ kind, what, answer }); };
      for (const t of trials) {
        if (t.hook !== h) continue;
        r.tried++;
        try {
          const a = m[h](t.ctx(), ...t.args);
          if (h === "afterAction") {
            if (!Array.isArray(a)) throw new Error(`afterAction returned ${short(a)}, not a list of effects`);
            const bad = hooks.validateEffects(a) ?? a.map((e) => (hooks.APPLIED_EFFECTS.includes(e.type) ? null : `the ${e.type} effect cannot be applied after an action`)).find(Boolean) ?? null;
            if (bad) throw new Error(String(bad));
            if (a.length) { r.acted++; sample("acted", t.what, short(a)); }
          } else if (a && typeof a === "object") { r.refused++; sample("refused", t.what, String(a.error ?? short(a)).slice(0, 200)); }
          else if (a === null && (OPT_IN.includes(h) || ANSWER.includes(h))) { r.allowed++; sample("allowed", t.what, "allowed"); }
        } catch (e) { if (r.threw.length < 3) r.threw.push({ what: t.what, error: String(e?.message || e).slice(0, 300) }); r.threwCount = (r.threwCount ?? 0) + 1; }
      }
    }
  }
} catch (e) {
  out.fatal = String(e?.stack || e?.message || e).slice(0, 1500);
}
console.log(JSON.stringify(out));
