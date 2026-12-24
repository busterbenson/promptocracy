// Build-time check of the effects a game's rule modules return (rule 107.4: a rule's code and tests are made to pass BEFORE it goes live).
//
// The engine validates every effect a hook returns (validateEffect, src/engine/hooks.js) when the hook RUNS: at night, or when a player moves. A rule whose
// code returned a malformed effect, and whose tests compared it with the same malformed call, therefore passed the build and failed in production: on
// 2026-11-30 Rickshaw's rule 512 called effects.grant(ref, id, { once }) (the options landed in the count slot) with upper case once keys, and the night's board
// step refused it on every cron tick for 85 minutes.
//
// checkModuleEffects calls each effect-returning hook of each module on fixture boards and runs what comes back through the engine's own validators, with the
// rule number in the message. It is run by scripts/check-game.mjs (so by the bundler and by the moderator's night), in the sandboxed child with the game's modules.
//
// What it does NOT do: prove a rule's effects valid on every board. A rule that returns a malformed effect only on a state the fixtures don't reach is not
// caught here; the rule's own tests should assert validateEffect(effect) === null on what it returns (exported from promptocracy/engine/testing).
// A hook that THROWS on a fixture board is not a failure: it may need real game state the fixtures lack, and a throw says nothing about a returned value. It is
// listed in `skipped` so the build log shows how much was not looked at.
import { APPLIED_EFFECTS, NIGHT_HOOK_EFFECTS, deepFreeze, validateEffect, validateEffects } from "./hooks.js";
import { island, makeCtx } from "./testing.js";

// The effect hooks and the effect types each takes, as the engine enforces them (hooks.js nightEffects / afterAction / applyAction / ending, item-grants onJoin).
const TAKES = {
  onJoin: ["grant"],
  afterAction: APPLIED_EFFECTS,
  onEnacted: NIGHT_HOOK_EFFECTS.onEnacted,
  dayEnd: NIGHT_HOOK_EFFECTS.dayEnd,
  night: NIGHT_HOOK_EFFECTS.night,
  applyAction: NIGHT_HOOK_EFFECTS.applyAction,
  ending: NIGHT_HOOK_EFFECTS.ending,
  nightEnd: ["endGame"],   // capability game-end
};
const MAX_PER_HOOK = 3;   // the same hook of the same rule reports at most this many distinct problems

/**
 * The boards the hooks are called on: a young game with three living players holding nothing, and a later one where a player is dead, every player holds each item of the
 * game's own catalog and each creature entry of it stands on the board. The game's catalog is the fixture catalog, because a rule that finds its entry in ctx.catalog
 * (703.4) returns nothing at all until the entry is there, and a check on a board without it would look at nothing. @rule 107.4
 */
export function fixtureBoards({ catalog = [], settings = {} } = {}) {
  const tiles = island();
  /** @rule 107.4 */
  const at = (i) => ({ x: tiles[i].x, y: tiles[i].y, z: 0 });
  const entries = (Array.isArray(catalog) ? catalog : []).filter((e) => e && typeof e === "object" && typeof e.id === "string" && typeof e.kind === "string")
    .map((e) => ({ id: e.id, kind: e.kind, name: typeof e.name === "string" ? e.name : null, madeBy: typeof e.madeBy === "string" ? e.madeBy : null, attrs: e.attrs && typeof e.attrs === "object" ? e.attrs : {} }));
  const held = Object.fromEntries(entries.filter((e) => e.kind === "item").map((e) => [e.id, 2]));
  const creatures = entries.filter((e) => e.kind === "creature").slice(0, 5).map((e, i) => ({ id: i + 1, entry: e.id, ...at(10 + i), hearts: Number.isInteger(e.attrs.hearts) ? e.attrs.hearts : 3, items: { ...held } }));
  // Each structure entry of the catalog stands on the board (up to 3), so the effects a rule returns after a structure action are checked too (capability structure-action). @rule 107.4
  const structures = entries.filter((e) => e.kind === "structure").slice(0, 3).map((e, i) => ({ id: i + 1, entry: e.id, ...at(Math.min(20 + i, tiles.length - 1)), w: e.attrs.size?.w ?? 1, h: e.attrs.size?.h ?? 1 }));
  const common = { catalog: entries, tiles, settings, structures, now: "2026-01-02T00:00:00.000Z" };
  return [
    { label: "a young game", ctx: makeCtx({ ...common, day: 1, players: [{ ref: "p1", ...at(0) }, { ref: "p2", ...at(1) }, { ref: "p3", ...at(2) }] }), creature: null },
    { label: "a later game, items held, a player dead", ctx: makeCtx({ ...common, day: 4, creatures, players: [{ ref: "p1", ...at(0), items: { ...held } }, { ref: "p2", ...at(1), items: { ...held } }, { ref: "p3", ...at(2), state: "dead", hearts: 0, deadDay: 3 }] }), creature: creatures[0] ?? null },
  ];
}

/** The params an action type's descriptor asks for, filled with values it would accept: another player, the smallest int. @rule 103.5 */
const paramsFor = (d, board) => Object.fromEntries((d.params ?? []).map((p) => [p.key, p.kind === "player" ? (p.other ? "p2" : "p1") : p.min]));

/**
 * Calls every effect-returning hook of every module on the fixture boards and validates what comes back. `modules` are the loaded rule modules (the default exports).
 * Returns {problems, calls, skipped}: a problem names the rule, the hook and the validator's message; `calls` counts the hook calls that answered; `skipped` lists the
 * hook calls that threw. @rule 107.4
 */
export function checkModuleEffects(modules, opts = {}) {
  const problems = [], skipped = [];
  let calls = 0;
  let boards;
  try { boards = fixtureBoards(opts); } catch (e) { return { problems, calls, skipped: [`the fixture boards could not be made: ${e?.message ?? e}`] }; }
  for (const m of modules) {
    const seen = new Map();   // hook -> distinct problems reported so far
    /** @rule 107.4 */
    const report = (hook, board, effect, why) => {
      const text = `rule ${m.rule} ${hook}: ${why}${effect === undefined ? "" : ` (the effect: ${JSON.stringify(effect)?.slice(0, 200)})`}`;   // not the board: the same problem on both boards is one line
      const list = seen.get(hook) ?? new Set();
      seen.set(hook, list);
      if (list.has(text) || list.size >= MAX_PER_HOOK) return;
      list.add(text);
      problems.push(text);
    };
    // One hook call: `args` build its arguments from the board; `one` is a hook that answers a single effect or null (ending).
    /** @rule 107.4 */
    const run = (hook, board, args, { one = false } = {}) => {
      if (typeof m[hook] !== "function") return;
      let out;
      try { out = m[hook](...args); } catch (e) { skipped.push(`rule ${m.rule} ${hook} on ${board.label}: threw ${String(e?.message ?? e).slice(0, 120)}`); return; }
      calls++;
      if (hook === "applyAction" && !Array.isArray(out) && typeof out?.error === "string" && out.error) return;   // a refusal of the details is an answer, not effects
      if (one) { if (out === null || out === undefined) return; out = [out]; }
      else out = out ?? [];
      const bad = validateEffects(out);
      if (bad) { const i = Array.isArray(out) ? out.findIndex((e) => validateEffect(e) !== null) : -1; return report(hook, board, i >= 0 ? out[i] : undefined, bad); }
      for (const e of out) if (!TAKES[hook].includes(e.type)) report(hook, board, e, `the ${e.type} effect can't be returned by ${hook} (it takes: ${TAKES[hook].join(", ")})`);
    };
    for (const board of boards) {
      const { ctx } = board, actor = { ref: "p1" };
      run("onJoin", board, [ctx, Object.freeze({ ref: "p2" })]);   // the joiner is already in ctx.players when onJoin runs (verify.ts inserts first; Hooks.onJoin)
      run("afterAction", board, [ctx, actor, { kind: "move", to: { x: ctx.tiles.list()[3].x, y: ctx.tiles.list()[3].y, z: 0 } }]);
      if (board.creature && ctx.catalog.some((e) => e.kind === "item")) run("afterAction", board, [ctx, actor, { kind: "give_creature", creature: board.creature.id, entry: ctx.catalog.find((e) => e.kind === "item").id }]);
      if (board.creature) run("afterAction", board, [ctx, actor, { kind: "strike", creature: board.creature.id }]);
      for (const it of ctx.catalog.filter((e) => e.kind === "item").slice(0, 3)) run("afterAction", board, [ctx, actor, { kind: "use_item", entry: it.id }]);   // using up an item (capability item-use)
      run("afterAction", board, [ctx, actor, { kind: "strike_player", target: "p2" }]);
      for (const s of ctx.structures) {   // every verb the rules offer on it, else "roll"
        const verbs = [];
        for (const m of modules) if (typeof m?.structureVerbs === "function") { try { for (const v of m.structureVerbs(ctx, s) ?? []) if (!verbs.includes(v)) verbs.push(v); } catch { /* a throwing structureVerbs is reported by its own check */ } }
        for (const verb of (verbs.length ? verbs : ["roll"]).slice(0, 4)) run("afterAction", board, [ctx, actor, { kind: "structure_action", structure: s.id, verb }]);
      }
      run("onEnacted", board, [ctx, Object.freeze({ number: 1, player: "p1", target: "101", kind: "edit" })]);
      run("dayEnd", board, [ctx, Object.freeze({ before: { p1: 0, p2: 0, p3: 0 }, given: [], enacted: [1] })]);
      run("night", board, [ctx, Object.freeze({ applied: [] })]);
      run("night", board, [ctx, Object.freeze({ applied: [1] })]);
      run("ending", board, [ctx, Object.freeze({ died: ["p3"] })], { one: true });
      // The night's end (capability game-end): an Era won by the Champion as the night began, by the winner of the Era before, by someone new, and no Era won.
      /** @rule 404 */
      const era = (n, champion) => ({ era: n, name: null, champion, day: n * 2 });
      /** @rule 404 */
      const won = (winner) => ({ era: 3, name: null, winner, reason: "reached the points to win" });
      for (const info of [{ won: won("p1"), champion: "p1", eras: [era(1, "p2"), era(2, "p1"), era(3, "p1")] }, { won: won("p2"), champion: "p1", eras: [era(1, "p2"), era(2, "p1"), era(3, "p2")] },
        { won: won("p2"), champion: "p1", eras: [era(1, "p3"), era(2, "p2"), era(3, "p2")] }, { won: null, champion: "p1", eras: [era(1, "p1")] }])
        run("nightEnd", board, [ctx, deepFreeze(info)]);
      if (typeof m.actionType === "function" && typeof m.applyAction === "function") {
        let d = null;
        try { d = m.actionType(); } catch { /* assembleRules reports an actionType that fails */ }
        if (d && d.type) run("applyAction", board, [ctx, Object.freeze({ type: d.type, params: paramsFor(d, board), number: 1, player: "p1" })]);
      }
    }
  }
  return { problems, calls, skipped };
}
