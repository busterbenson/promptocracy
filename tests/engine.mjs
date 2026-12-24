// The rule-module engine and the game bundler, no server and no network. Run: node tests/engine.mjs
// Covers hook composition, effect validation, the module lint, RULES.md/settings/module agreement, the starter
// pack's own tests, and scripts/bundle-games.mjs (fixtures, a local git remote with day-N tags, failure cases,
// and that game code runs with a scrubbed environment).
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readFileSync, realpathSync, statSync, unlinkSync, utimesSync, writeFileSync } from "node:fs";
import { scratchDir } from "./scratch.mjs";
import { tmpdir } from "node:os";
import { join as pjoin } from "node:path";
import { pathToFileURL } from "node:url";
import { ROOT } from "./lib.mjs";
import { NO_RULE_POSTS } from "../src/engine/capabilities/notes.js";
import { ACTION_KINDS, APPLIED_EFFECTS, EFFECT_TYPES, HOOKS, NIGHT_EFFECTS, NO_RULE_GIVES, RuleError, RuleSetError, assembleRules, deepFreeze, defineRule, effects, makeContext, makeTiles, refuse, rngFor, seededRng, validateActionType, validateEffect } from "../src/engine/hooks.js";
import { lintModule } from "../src/engine/lint.js";
import { applyBoard, createBoard } from "../src/engine/board-night.js";
import { loadGame, makeCtx, validateEffect as testingValidateEffect, validateEffects as testingValidateEffects } from "../src/engine/testing.js";
import { checkModuleEffects } from "../src/engine/effects-check.js";
import placement from "../src/engine/capabilities/placement.js";
import { checkRulebook, citedRules, parseRulesMd } from "../src/engine/rulesmd.js";
import { DEFAULT_SETTINGS, validateSettings } from "../src/lib/settings.js";
import { BundleError, bundleGames, checkTree, latestDayTag, runNode, runSandboxed } from "../scripts/bundle-games.mjs";
import * as api from "../src/engine/api.js";
import { checkFileClaims, claimMap, findFunctions, hookClaimProblems, knownNumbers, overClaimed, worksWith } from "../src/engine/claims.js";
import { runClaimsCheck, todoDoc } from "../scripts/check-rule-claims.mjs";
import { addDays, dayGate, isLocked, localDate, lockMessage, nextMidnight, startOfDate } from "../src/lib/day-gate.js";
import { OPTIONAL_SETTINGS, getSettings, validTimeZone } from "../src/lib/settings.js";

let pass = 0, fail = 0;
const check = (name, ok, detail = "") => {
  if (ok) { pass++; console.log(`  ok    ${name}`); } else { fail++; console.log(`  FAIL  ${name}${detail ? "  -> " + detail : ""}`); }
};
const J = JSON.stringify;
const throws = (f) => { try { f(); return null; } catch (e) { return e; } };
const ctx = makeContext({ now: "t", settings: DEFAULT_SETTINGS, players: [{ ref: "a", x: 0, y: 0 }], tiles: makeTiles([{ x: 0, y: 0, z: 0 }]), rng: seededRng("k") });
const A = { ref: "a" };

console.log("hook composition");
const m = (rule, hooks) => defineRule({ rule, ...hooks });
const one = m(505, { spawnTile: (c, cand) => cand[0] ?? null });
const order = m(107, { applyOrder: (c, p) => [...p].sort((a, b) => a.number - b.number) }); // the one order rule every rule set needs (107.2)

console.log("action types (rule 103.5): actionType names one, applyAction does it");
{
  const grant = { type: "grant", name: "Grant points", touches: [401, 402], params: [{ key: "to", label: "To", kind: "player", other: true }, { key: "amount", label: "Points", kind: "int", min: 1, max: 10 }] };
  const mod = (rule, d = grant, apply = (c, a) => [effects.points(a.params.to, a.params.amount, `P${a.number}`)]) => m(rule, { actionType: () => d, applyAction: apply });
  const base = [one, order];
  const rs = assembleRules([...base, mod(901)]);
  check("the engine lists each module's action type, tagged with its rule, as frozen plain data", J(rs.actionTypes()) === J([{ ...grant, rule: 901 }]) && Object.isFrozen(rs.actionTypes()[0]) && assembleRules(base).actionTypes().length === 0);
  check("applyAction runs the module of that type and tags its points with the rule", J(rs.applyAction(ctx, { type: "grant", params: { to: "a", amount: 4 }, number: 9, player: "b" })) === J([{ type: "points", player: "a", delta: 4, reason: "P9", rule: 901 }]));
  check("applyAction of a type the game doesn't have answers null (never an empty list: the proposal is not applied)", rs.applyAction(ctx, { type: "resurrect", params: {}, number: 1, player: "a" }) === null);
  check("applyAction takes only points: a chart or a champion is refused with a RuleError naming the hook", (() => {
    const e = throws(() => assembleRules([...base, mod(901, grant, () => [effects.champion("a", "x")])]).applyAction(ctx, { type: "grant", params: { to: "a", amount: 1 }, number: 1, player: "b" }));
    return e instanceof RuleError && e.rule === 901 && /champion effect can't be returned by applyAction \(it takes: points\)/.test(e.message);
  })());
  check("the action it is given is frozen: a module can't change the proposal it was handed", (() => {
    const e = throws(() => assembleRules([...base, mod(901, grant, (c, a) => { a.params.amount = 99; return []; })]).applyAction(ctx, { type: "grant", params: { to: "a", amount: 1 }, number: 1, player: "b" }));
    return e instanceof RuleError;
  })());
  const bad = (what, d) => { const e = throws(() => assembleRules([...base, mod(901, d)])); return e instanceof RuleSetError && e.message.includes(what); };
  check("a module with actionType and no applyAction (or the reverse) fails assembly", throws(() => assembleRules([...base, m(901, { actionType: () => grant })])) instanceof RuleSetError && throws(() => assembleRules([...base, m(901, { applyAction: () => [] })])) instanceof RuleSetError);
  check("two modules naming one action type fail assembly", throws(() => assembleRules([...base, mod(901), mod(902)]))?.message.includes("named by two rules") === true);
  check("a bad descriptor fails assembly, with the reason: type id, name, touches, params, int bounds, duplicate key",
    bad("type id", { ...grant, type: "Grant!" }) && bad("name", { ...grant, name: "" }) && bad("touches", { ...grant, touches: [] }) && bad("touches", { ...grant, touches: [12] }) &&
    bad("min and max", { ...grant, params: [{ key: "n", label: "N", kind: "int", min: 5, max: 1 }] }) && bad("player or an int", { ...grant, params: [{ key: "n", label: "N", kind: "text" }] }) &&
    bad("its own key", { ...grant, params: [{ key: "n", label: "N", kind: "player" }, { key: "n", label: "M", kind: "player" }] }) && validateActionType(grant) === null);
  check("a module may refuse the details when applying: applyAction answers {error} (never an empty list), and a type the game lacks still answers null", (() => {
    const rr = assembleRules([...base, mod(901, grant, () => refuse("too many"))]);
    const r = rr.applyAction(ctx, { type: "grant", params: { to: "a", amount: 1 }, number: 1, player: "b" });
    return r && !Array.isArray(r) && r.error === "too many" && rr.applyAction(ctx, { type: "x", params: {}, number: 1, player: "b" }) === null;
  })());
  check("an action type that throws in actionType fails assembly instead of being skipped", throws(() => assembleRules([...base, m(901, { actionType: () => { throw new Error("no"); }, applyAction: () => [] })])) instanceof RuleSetError);
}
check("actionAllowed: modules run in RULE order, not list order, and the first refusal wins", (() => {
  const calls = [];
  const r = assembleRules([
    m(504, { actionAllowed: () => { calls.push(504); return refuse("late", 409); } }),
    m(202, { actionAllowed: () => { calls.push(202); return refuse("early", 403); } }),
    one,
    order,
  ]).actionAllowed(ctx, A, { kind: "move" });
  return J(calls) === "[202]" && r.error === "early" && r.status === 403 && r.rule === 202;
})());
check("actionAllowed: a null (or undefined) from every module is null; a refusal defaults to status 400", (() => {
  const rs = assembleRules([m(202, { actionAllowed: () => null }), m(204, { actionAllowed: () => undefined }), one, order]);
  const rs2 = assembleRules([m(202, { actionAllowed: () => ({ error: "no" }) }), one, order]);
  return rs.actionAllowed(ctx, A, { kind: "move" }) === null && rs2.actionAllowed(ctx, A, { kind: "move" }).status === 400;
})());
check("actionAllowed: a malformed answer (a string, a bad status) is a RuleError naming the rule, never a quiet pass", (() => {
  const bad = (v) => throws(() => assembleRules([m(202, { actionAllowed: () => v }), one, order]).actionAllowed(ctx, A, { kind: "move" }));
  const e = bad("nope");
  return e instanceof RuleError && e.rule === 202 && bad({ error: "x", status: 200 }) instanceof RuleError && bad({ error: "" }) instanceof RuleError;
})());
check("a module that throws becomes a RuleError with its rule and hook", (() => {
  const e = throws(() => assembleRules([m(202, { actionAllowed: () => { throw new Error("boom"); } }), one, order]).actionAllowed(ctx, A, { kind: "move" }));
  return e instanceof RuleError && e.rule === 202 && e.hook === "actionAllowed" && /boom/.test(e.message);
})());
check("afterAction: effects of every module are joined in rule order", (() => {
  const rs = assembleRules([
    m(504, { afterAction: () => [api.effects.chart([{ x: 1, y: 1 }])] }),
    m(402, { afterAction: () => [api.effects.points("a", 10, "why")] }),
    one,
    order,
  ]);
  const out = rs.afterAction(ctx, A, { kind: "move" });
  return out.length === 2 && out[0].type === "points" && out[1].type === "chart" && out[1].tiles[0].z === 0;
})());
check("afterAction: an invalid effect from a module is a RuleError", throws(() => assembleRules([m(504, { afterAction: () => [{ type: "chart", tiles: [{ x: 0.5, y: 0 }] }] }), one, order]).afterAction(ctx, A, { kind: "move" })) instanceof RuleError);
check("afterAction: no implementers is an empty list", J(assembleRules([one, order]).afterAction(ctx, A, { kind: "move" })) === "[]");
check("spawnTile: exactly one module; zero or two fail when the rules are assembled, naming the hook", (() => {
  const none = throws(() => assembleRules([m(202, {})]));
  const two = throws(() => assembleRules([one, order, m(506, { spawnTile: () => null })]));
  return none instanceof RuleSetError && /spawnTile needs exactly one rule to implement it, found 0/.test(none.message) &&
    two instanceof RuleSetError && /found 2 \(505, 506\)/.test(two.message);
})());
check("spawnTile: returns one of the candidates (a copy), null for no room, and refuses a tile that is not a candidate", (() => {
  const cand = [{ x: 1, y: 2, z: 0 }, { x: 3, y: 4, z: 0 }];
  const ok = assembleRules([m(505, { spawnTile: (c, cs) => cs[1] }), order]).spawnTile(ctx, cand);
  const none = assembleRules([m(505, { spawnTile: () => null }), order]).spawnTile(ctx, cand);
  const off = throws(() => assembleRules([m(505, { spawnTile: () => ({ x: 9, y: 9, z: 0 }) }), order]).spawnTile(ctx, cand));
  return J(ok) === '{"x":3,"y":4,"z":0}' && none === null && off instanceof RuleError;
})());
check("a module implementing a hook the engine doesn't run yet (tally, voteMark, electorate) is refused, so it can't bundle and silently do nothing", (() => {
  const problems = throws(() => assembleRules([m(202, { tally: () => 1, electorate: () => [] }), one, order]))?.problems ?? [];
  return problems.some((x) => /tally is not run by the engine yet/.test(x)) && problems.some((x) => /electorate is not run by the engine yet/.test(x)) &&
    throws(() => defineRule({ rule: 202, voteMark: () => "majority" })) instanceof RuleSetError &&
    J(Object.entries(HOOKS).filter(([, h]) => !h.wired).map(([k]) => k)) === '["voteMark","electorate","tally"]';
})());
check("applyOrder (107.2) is a decide hook: a rule set needs exactly one", (() => {
  const none = throws(() => assembleRules([one]))?.problems ?? [];
  const two = throws(() => assembleRules([one, order, m(108, { applyOrder: (c, p) => p })]))?.problems ?? [];
  return none.some((x) => /applyOrder needs exactly one rule to implement it, found 0/.test(x)) && two.some((x) => /applyOrder needs exactly one rule to implement it, found 2 \(107, 108\)/.test(x));
})());
check("applyOrder: the order rule's answer, as the caller's own rows; an answer that drops, adds or repeats a proposal is a RuleError", (() => {
  const rows = [{ number: 5, id: "x5" }, { number: 2, id: "x2" }];
  const got = assembleRules([one, order]).applyOrder(ctx, rows);
  const drop = throws(() => assembleRules([one, m(107, { applyOrder: (c, p) => p.slice(1) })]).applyOrder(ctx, rows));
  const dup = throws(() => assembleRules([one, m(107, { applyOrder: (c, p) => [p[0], p[0]] })]).applyOrder(ctx, rows));
  return J(got.map((r) => r.id)) === '["x2","x5"]' && got[0] === rows[1] && drop instanceof RuleError && dup instanceof RuleError;
})());
check("onEnacted (401) and dayEnd (402): effects joined in rule order, each tagged with its rule; only points and champion at night", (() => {
  const rs = assembleRules([one, order, m(401, { onEnacted: (c, p) => [effects.points(p.player, 10, "x")] }), m(402, { dayEnd: (c, r) => r.given.map((g) => effects.champion(g.player, "y")) }), m(403, { onEnacted: () => [effects.points("b", 1, "z")] })]);
  const e = rs.onEnacted(ctx, { number: 1, player: "a" });
  const w = rs.dayEnd(ctx, { before: {}, given: [{ player: "a", delta: 10 }] });
  const chart = throws(() => assembleRules([one, order, m(401, { onEnacted: () => [effects.chart([{ x: 0, y: 0 }])] })]).onEnacted(ctx, { number: 1, player: "a" }));
  const frozen = throws(() => assembleRules([one, order, m(401, { onEnacted: (c, p) => { p.player = "me"; return []; } })]).onEnacted(ctx, { number: 1, player: "a" }));
  return J(e.map((x) => [x.rule, x.player, x.delta])) === '[[401,"a",10],[403,"b",1]]' && w.length === 1 && w[0].type === "champion" && w[0].rule === 402 && chart instanceof RuleError && frozen instanceof RuleError;
})());
check("each night hook takes only the effect its enactment applies: a champion from onEnacted, or points from dayEnd, is refused with a RuleError naming the hook (never dropped)", (() => {
  const winEnacted = throws(() => assembleRules([one, order, m(401, { onEnacted: (c, p) => [effects.champion(p.player, "x")] })]).onEnacted(ctx, { number: 1, player: "a" }));
  const pointsEnd = throws(() => assembleRules([one, order, m(402, { dayEnd: () => [effects.points("a", 5, "y")] })]).dayEnd(ctx, { before: {}, given: [] }));
  return winEnacted instanceof RuleError && winEnacted.rule === 401 && /champion effect can't be returned by onEnacted \(it takes: points\)/.test(winEnacted.message) &&
    pointsEnd instanceof RuleError && pointsEnd.rule === 402 && /points effect can't be returned by dayEnd \(it takes: champion\)/.test(pointsEnd.message);
})(), "");
check("a bad module is refused: unknown hook, non-function hook, rule number missing or out of range, the same rule twice", (() => {
  const p = (mods) => throws(() => assembleRules(mods))?.problems ?? [];
  return p([{ rule: 202, dance: () => 1 }, one, order]).some((x) => /unknown hook dance/.test(x)) &&
    p([{ rule: 202, actionAllowed: "yes" }, one, order]).some((x) => /must be a function/.test(x)) &&
    p([{ actionAllowed: () => null }, one, order]).some((x) => /whole number from 100/.test(x)) &&
    p([{ rule: 5, actionAllowed: () => null }, one, order]).length > 0 &&
    p([m(202, {}), m(202, {}), one, order]).some((x) => /two modules/.test(x)) &&
    throws(() => defineRule({ rule: 202, nope: () => 1 })) instanceof RuleSetError;
})());
check("ctx is deep-frozen plain data: a hook cannot change the players, the settings or the turn", (() => {
  const c = makeContext({ now: "t", settings: structuredClone(DEFAULT_SETTINGS), players: [{ ref: "a", x: 0, y: 0 }] });
  return Object.isFrozen(c) && Object.isFrozen(c.players) && Object.isFrozen(c.players[0]) && Object.isFrozen(c.settings["board.island"]) && Object.isFrozen(c.turn) &&
    throws(() => { "use strict"; c.players[0].x = 5; }) instanceof TypeError && throws(() => { "use strict"; c.settings.max_players = 1; }) instanceof TypeError;
})());
check("ctx.tiles answers has/get/list, with z defaulting to the ground; ctx.rng is a float in [0,1)", (() => {
  const t = makeTiles([{ x: 1, y: 2, z: 0 }, { x: 3, y: 4, z: 1 }]);
  const r = seededRng("s");
  const vals = Array.from({ length: 1000 }, () => r());
  return t.has(1, 2) && !t.has(1, 2, 1) && t.has(3, 4, 1) && t.get(3, 4, 1).z === 1 && t.list().length === 2 && vals.every((v) => v >= 0 && v < 1) && new Set(vals).size > 990;
})());
check("seededRng: same seed, same numbers; different seed, different numbers", (() => {
  const a = seededRng("g:1"), b = seededRng("g:1"), c = seededRng("g:2");
  const x = [a(), a(), a()], y = [b(), b(), b()], z = [c(), c(), c()];
  return J(x) === J(y) && J(x) !== J(z);
})());
check("rngFor (the one seam for ctx.rng): unset is the real random source; a seed repeats per label and differs by label; fixed:<n> always answers n", (() => {
  const run = (pin, label) => { const r = rngFor(pin, label); return [r(), r(), r()]; };
  const real = run(undefined, "x"), again = run(undefined, "x"), f = rngFor("fixed:0.04", "x");
  return J(run("s", "g:night 1")) === J(run("s", "g:night 1")) && J(run("s", "g:night 1")) !== J(run("s", "g:night 2")) && J(run("s", "g:night 1")) !== J(run("t", "g:night 1"))
    && real.every((v) => v >= 0 && v < 1) && J(real) !== J(again) && f() === 0.04 && f() === 0.04 && rngFor("fixed:1", "x")() < 1;
})());
check("the action kinds are move, propose, vote, end_turn, give_heart, give_item, give_creature, strike, strike_player, use_item, structure_action; and deepFreeze is idempotent", J(ACTION_KINDS) === '["move","propose","vote","end_turn","give_heart","give_item","give_creature","strike","strike_player","use_item","structure_action"]' && deepFreeze(deepFreeze({ a: { b: 1 } })).a.b === 1);

console.log("effects");
check("a chart effect needs integer tiles inside the world, at most 500", validateEffect({ type: "chart", tiles: [{ x: 1, y: 2, z: 0 }] }) === null && validateEffect({ type: "chart", tiles: [{ x: 1.5, y: 0 }] }) !== null && validateEffect({ type: "chart", tiles: [{ x: 2e6, y: 0 }] }) !== null && validateEffect({ type: "chart", tiles: Array.from({ length: 501 }, () => ({ x: 0, y: 0 })) }) !== null && validateEffect({ type: "chart" }) !== null);
check("chart keeps a tile's entry", (() => {
  const e = effects.chart([{ x: 1, y: 2, entry: "T1" }, { x: 3, y: 4, z: 1 }]);
  return validateEffect(e) === null && e.tiles[0].entry === "T1" && !("entry" in e.tiles[1]) && J(e.tiles[1]) === J({ x: 3, y: 4, z: 1 }) && validateEffect({ type: "chart", tiles: [{ x: 0, y: 0, entry: "T1" }] }) === null;
})());
check("chart refuses an entry that is not a short string", [7, null, "", "T".repeat(41), {}, ["T1"], true].every((entry) => validateEffect({ type: "chart", tiles: [{ x: 0, y: 0, entry }] }) !== null) && validateEffect({ type: "chart", tiles: [{ x: 0, y: 0, entry: "T".repeat(40) }] }) === null && J(effects.chart([{ x: 0, y: 0, entry: 7 }]).tiles) === J([{ x: 0, y: 0, z: 0 }]));
check("makeTiles exposes entry, null by default", (() => {
  const t = makeTiles([{ x: 1, y: 2, z: 0 }, { x: 3, y: 4, z: 0, entry: "T2" }]);
  return t.get(1, 2).entry === null && t.get(3, 4).entry === "T2" && Object.isFrozen(t.get(3, 4)) && t.list().length === 2;
})());
check("points, log and champion effects have their own shapes; an unknown type fails", validateEffect({ type: "points", player: "a", delta: 10, reason: "r" }) === null && validateEffect({ type: "points", player: "a", delta: 1.5, reason: "r" }) !== null && validateEffect({ type: "log", template: "t", args: {} }) === null && validateEffect({ type: "log", template: "t", args: [] }) !== null && validateEffect({ type: "champion", player: "a", reason: "r" }) === null && validateEffect({ type: "champion", player: "a" }) !== null && validateEffect({ type: "win", player: "a", reason: "r" }) !== null && validateEffect({ type: "spawn" }) !== null && validateEffect(null) !== null);

console.log("the engine API a game imports");
check("promptocracy/engine exports exactly the promised names", J(Object.keys(api).sort()) === J(["ACTION_KINDS", "DIAGONAL_MOVES", "ENGINE_VERSION", "HOOKS", "SHARED_TILES", "SPELL_EFFECTS", "attr", "chartOffsets", "chartedAround", "defineRule", "effects", "entryMadeBy", "refuse", "structureAt", "tileLabel", "validCoord", "withinSteps"]), J(Object.keys(api).sort()));
check("package.json exports ./engine (+ types) and ./engine/testing, nothing else of src", (() => {
  const e = JSON.parse(readFileSync(pjoin(ROOT, "package.json"), "utf8")).exports;
  return e["./engine"].default === "./src/engine/api.js" && e["./engine"].types === "./src/engine/api.d.ts" && e["./engine/testing"] === "./src/engine/testing.js" && Object.keys(e).length === 3;
})());
check("a module resolves promptocracy/engine through the package's own name (what a game's tests do)", (await import("promptocracy/engine")).defineRule === defineRule);
check("wrangler.toml aliases promptocracy/engine to the same file and runs the bundler as the build", (() => {
  const t = readFileSync(pjoin(ROOT, "wrangler.toml"), "utf8");
  return /\[build\]\s*\ncommand = "node scripts\/bundle-games\.mjs"/.test(t) && /\[alias\]\s*\n"promptocracy\/engine" = "\.\/src\/engine\/api\.js"/.test(t);
})());

console.log("the module lint");
const L = (src) => lintModule(src, "m");
const GOOD = `import { defineRule, refuse } from "promptocracy/engine";\nexport default defineRule({ rule: 202, actionAllowed(ctx) { return ctx.turn.moved ? refuse("no") : null; } });`;
check("a module that imports only promptocracy/engine passes (single or double quotes, several lines)", L(GOOD).length === 0 && L(`import {\n  defineRule,\n  refuse,\n} from 'promptocracy/engine'\n`).length === 0);
check("the starter pack and the fixture game pass the lint", ["templates/rules/202.ts", "templates/rules/504.ts", "templates/rules/505.ts", "tests/fixtures/games/bundled/rules/202.ts"].every((f) => L(readFileSync(pjoin(ROOT, f), "utf8")).length === 0));
check("fetch is refused, as a call, as a bare name and in a template expression", L(`export default { rule: 1, a() { return fetch("https://x"); } }`).length > 0 && L("const a = `${fetch}`").length > 0);
for (const bad of ["globalThis", "self", "window", "eval", "Function", "process", "env", "caches", "require", "crypto", "constructor", "__proto__", "Reflect", "Proxy", "XMLHttpRequest", "WebSocket", "WebAssembly", "setTimeout", "setInterval", "prototype"]) {
  check(`${bad} is refused`, L(`const x = ${bad};`).some((p) => p.includes(`"${bad}"`)), J(L(`const x = ${bad};`)));
}
check("an import of anything else is refused: node:fs, a relative file, a package, a url", ["node:fs", "./helper.ts", "zod", "https://evil.example/x.js", "promptocracy/engine/testing", "promptocracy"].every((s) => L(`import x from "${s}";`).length > 0));
check("a re-export of another module and export * are refused; a type-only import is erased (not an import at all)", L(`export { a } from "./a.ts";`).length > 0 && L(`export * from "./a.ts";`).length > 0 && L(`import type { T } from "zod"; export const a = 1;`).length === 0);
check("dynamic import(), import.meta and a bare import are refused", L(`await import("node:fs");`).length > 0 && L(`const u = import.meta.url;`).length > 0 && L(`import "node:fs";`).length > 0 && L(`await import ('x')`).length > 0);
check("an UNUSED import of another module is still refused (TypeScript would drop it; node would run it)", L(`import fs from "node:fs";\nexport const a = 1;`).length > 0);
check("no trick hides a banned import or name: a comment between import and (, between from and the quote, a unicode escape of fetch or env, a regex literal holding a quote", [
  `export const f = () => import/**/("cloudflare:workers");`,
  `import {x} from /* c */ "cloudflare:workers";\nexport const a = x;`,
  `export const a = \\u0066etch;`,
  `const r = /'/; fetch(u); const s = '';`,
  `export const a = \\u0065nv;`,
].every((src) => L(src).length > 0));
check("a banned word in a COMMENT is fine now (the lint reads the parsed code), in a string it is not", L(`// fetch(url) is not allowed\nexport const a = 1;`).length === 0 && L(`/* env */ export const a = 1;`).length === 0 && L(`export const a = "fetch";`).length > 0);
check("a file that does not parse is reported, not crashed on", L(`export const = ;`)[0].includes("does not parse"));
check("a TEST may import node:test, node:assert, the engine, its testing helpers and its own files, and may use import.meta", lintModule(`import { test } from "node:test";\nimport assert from "node:assert/strict";\nimport { makeCtx, loadGame } from "promptocracy/engine/testing";\nimport rule from "./202.ts";\nimport other from "./rulebook.test.ts";\nconst g = await loadGame(import.meta.url); test("x", () => assert.ok(rule && other && g && makeCtx));`, "t", "test").length === 0);
check("a TEST may not import node:fs, node:child_process, node:net, a package, a parent folder or a url, nor name fetch/process/env", ["node:fs", "node:child_process", "node:net", "node:os", "zod", "../x.ts", "https://x.example/a.js", "./a.js"].every((s) => lintModule(`import x from "${s}";\nexport const a = x;`, "t", "test").length > 0) && lintModule(`export const a = process.cwd();`, "t", "test").length > 0 && lintModule(`export const a = fetch;`, "t", "test").length > 0);
check("a word that merely contains a banned one (environment, fetched, selfie, processing, newFunction) is fine", L(`const environment = 1, fetched = 2, selfie = 3, processing = 4, newFunction = 5; const s = "Chalant is processing";`).length === 0);
check("a lint problem names the line of the printed code", /line \d+/.test(L(`export const a = 1;\nexport const b = fetch;`)[0]));

console.log("RULES.md, settings and modules agree");
const R = "# Rules\n\n## 100. A\n\n### 101 One [m]\nText [setting: max_players]\n\n### 102 Two [m]\nMore.\n<!-- ### 999 Hidden [setting: nope] -->\n";
check("parseRulesMd reads rules and setting tags, ignoring HTML comments", J(parseRulesMd(R)) === J({ rules: [{ number: 101, title: "One", mark: "majority" }, { number: 102, title: "Two", mark: "majority" }], settingTags: ["max_players"], interpretedTags: [] }), J(parseRulesMd(R)));
check("the starter RULES.md, settings.json and modules agree", checkRulebook({ rulesMd: readFileSync(pjoin(ROOT, "templates/RULES.md"), "utf8"), settings: JSON.parse(readFileSync(pjoin(ROOT, "templates/settings.json"), "utf8")), moduleRules: [202, 504, 505] }).length === 0);
check("templates/settings.json is exactly the default settings, and valid", J(JSON.parse(readFileSync(pjoin(ROOT, "templates/settings.json"), "utf8"))) === J(DEFAULT_SETTINGS) && validateSettings(DEFAULT_SETTINGS).length === 0);
check("a [setting] with no key, a key with no [setting], a module for a missing rule, a repeated rule number and an empty rulebook are all reported", (() => {
  const s = { ...DEFAULT_SETTINGS };
  const out = checkRulebook({ rulesMd: R, settings: s, moduleRules: [101, 777] });
  const dup = checkRulebook({ rulesMd: R + "\n### 101 Again [m]\nx\n", settings: s, moduleRules: [] });
  const none = checkRulebook({ rulesMd: "nothing", settings: s, moduleRules: [] });
  return out.some((p) => /rules\/777\.ts is a module for rule 777/.test(p)) && out.some((p) => /settings\.json has board\.island but no rule/.test(p)) &&
    checkRulebook({ rulesMd: R.replace("max_players", "board.nope"), settings: s, moduleRules: [] }).some((p) => /names \[setting: board\.nope\] but settings\.json has no/.test(p)) &&
    dup.some((p) => /numbers rule 101 twice/.test(p)) && none.some((p) => /has no rules/.test(p));
})());

check("rule 109.1: text under a rule's title fails always (a rule has no text of its own), and so does a clause under another rule's number", (() => {
  const book = (body) => `# R\n\n## 100. A\n\n${body}`;
  const s = { ...DEFAULT_SETTINGS };
  const text = checkRulebook({ rulesMd: book("### 101 One [m]\nText of its own.\n\n**101.1** A clause.\n"), settings: s, moduleRules: [] }).filter((p) => /text under rule 101/.test(p));
  const planted = checkRulebook({ rulesMd: book("### 101 One [m]\n**101.1** A.\n\n### 102 Two [m]\n**101.2** Strayed.\n"), settings: s, moduleRules: [] }).filter((p) => /clause 101\.2 sits under rule 102/.test(p));
  const clean = checkRulebook({ rulesMd: book("### 101 One [m]\n**101.1** A.\n\n**101.2** B.\n"), settings: s, moduleRules: [] }).filter((p) => !/settings\.json|\[setting/.test(p));
  return text.length === 1 && planted.length === 1 && clean.length === 0;
})());
check("rule 109.1: before day 1 a rule's clauses run from 1 with no gap; once the game has started a repealed clause leaves its number empty", (() => {
  const gap = `# R\n\n## 100. A\n\n### 101 One [m]\n**101.1** A.\n\n**101.3** C, after 101.2 was repealed.\n\n### 102 Two [m]\n**102.2** Starts at two.\n`;
  const s = { ...DEFAULT_SETTINGS };
  const pre = checkRulebook({ rulesMd: gap, settings: s, moduleRules: [], beforeDayOne: true }).filter((p) => /no gap/.test(p));
  const started = checkRulebook({ rulesMd: gap, settings: s, moduleRules: [] }).filter((p) => !/settings\.json|\[setting/.test(p));
  const out = checkRulebook({ rulesMd: "# R\n\n## 100. A\n\n### 101 One [m]\n**101.2** B.\n\n**101.1** A.\n", settings: s, moduleRules: [] }).filter((p) => /out of order|no gap/.test(p));
  return pre.length === 2 && /101\.1, 101\.3/.test(pre[0]) && /102\.2/.test(pre[1]) && started.length === 0 && out.length === 0;
})());
check("rule 109.1: clause numbers are names, not positions: a clause added after 504.1 (504.3, before 504.2) passes, before day 1 and after; a number twice or under the wrong rule still fails", (() => {
  const tplMd = readFileSync(pjoin(ROOT, "templates/RULES.md"), "utf8");
  const settings = JSON.parse(readFileSync(pjoin(ROOT, "templates/settings.json"), "utf8"));
  const i1 = tplMd.indexOf("**504.1**"), i2 = tplMd.indexOf("**504.2**");
  const added = tplMd.slice(0, i2) + "**504.3** A new clause, added after 504.1.\n\n" + tplMd.slice(i2);
  const run = (md, d1) => checkRulebook({ rulesMd: md, settings, moduleRules: [202, 504, 505], beforeDayOne: d1 });
  const order = [...added.matchAll(/^\*\*(504\.\d)\*\*/gm)].map((m) => m[1]).join();
  const twice = tplMd.slice(0, i2) + "**504.1** Again.\n\n" + tplMd.slice(i2);
  return i1 > 0 && i2 > i1 && order === "504.1,504.3,504.2" && run(added, true).length === 0 && run(added, false).length === 0 &&
    run(twice, true).some((p) => /twice/.test(p));
})());
check("rule 109.1: a parenthesized list cites every number in it: (103.1, 103.5), 'and', 'or' and 'to'; the starter book (106.2 cites both) is clean, and removing 103.5 reports the dangling citation in 106.2", (() => {
  const tplMd = readFileSync(pjoin(ROOT, "templates/RULES.md"), "utf8");
  const settings = JSON.parse(readFileSync(pjoin(ROOT, "templates/settings.json"), "utf8"));
  const run = (md) => checkRulebook({ rulesMd: md, settings, moduleRules: [202, 504, 505] });
  const m = tplMd.match(/^\*\*103\.5\*\*[\s\S]*?\n\n/m);
  const without = run(tplMd.replace(m[0], ""));
  const s = { ...DEFAULT_SETTINGS };
  const md = (t) => `# R\n\n## 100. A\n\n### 101 One [m]\n**101.1** ${t}\n\n**101.3** Third.\n`;
  const bad = (t) => checkRulebook({ rulesMd: md(t), settings: s, moduleRules: [] }).filter((p) => /cites/.test(p));
  return run(tplMd).length === 0 && without.some((p) => /cites 103\.5/.test(p)) && citedRules("(103.1, 103.5)").join() === "103.1,103.5" &&
    bad("See (101.1, 101.3).").length === 0 && bad("See (101.1, 101.2).").length === 1 && bad("See (101.1 and 101.2).").length === 1 && bad("See (101.1, 101.3, and 101.4).").length === 1 &&
    bad("See (101.1 to 101.2).").length === 1 && bad("See (101.1,\n101.2).").length === 1;
})());
check("rule 109.1: a citation of a clause, rule or block the book does not have fails always, in both forms and for a repealed clause's number; 'Suber's rule 213' is not a citation", (() => {
  const s = { ...DEFAULT_SETTINGS };
  const md = (t) => `# R\n\n## 100. A\n\n### 101 One [m]\n**101.1** ${t}\n\n**101.3** Third.\n`;
  const bad = (t) => checkRulebook({ rulesMd: md(t), settings: s, moduleRules: [] }).filter((p) => /cites/.test(p));
  return bad("See (101.3) and rule 101 and block 100.").length === 0 && bad("See (101.2).").length === 1 && /101\.2/.test(bad("See (101.2).")[0]) && bad("See rule 105.").length === 1 && bad("See rules 101.1 and 999.").length === 1 &&
    bad("See block 900.").length === 1 && bad("(Suber's rule 213.)").length === 0 && bad("See (rule 101.1, 101.3).").length === 0;
})());
check("the starter RULES.md has no gap before day 1, and the three planted checks all hold on it too", checkRulebook({ rulesMd: readFileSync(pjoin(ROOT, "templates/RULES.md"), "utf8"), settings: JSON.parse(readFileSync(pjoin(ROOT, "templates/settings.json"), "utf8")), moduleRules: [202, 504, 505], beforeDayOne: true }).length === 0);
check("rule 109.1: a reported line is the line of the file even under a multi-line header comment, and a paragraph under a title is reported once; a [Repealed] or [Moved to N] marker under a title is not text", (() => {
  const md = "<!--\nheader\ncomment\n-->\n# R\n\n## 100. A\n\n### 101 One [m]\nStray line one\nstray line two\n\n### 102 Two [m]\n[Repealed]\n\n### 103 [Moved to 302]\n";
  const out = checkRulebook({ rulesMd: md, settings: { ...DEFAULT_SETTINGS }, moduleRules: [] }).filter((p) => /text under/.test(p));
  return out.length === 1 && /line 10:/.test(out[0]);
})());
check("rule 105.1: every rule carries a mark and a block carries none; a [Moved to N] forwarder needs none", (() => {
  const s = { max_players: 8 };
  const ok = checkRulebook({ rulesMd: "# R\n\n## 100. A\n\n### 101 One [u]\n**101.1** T [setting: max_players]\n\n### 102 Two [m]\n**102.1** U.\n\n### 103 [Moved to 302]\n", settings: s, moduleRules: [] }).filter((p) => /mark/.test(p));
  const old = checkRulebook({ rulesMd: "# R\n\n## 100. A [unanimous]\n\n### 101 One\n**101.1** T [setting: max_players]\n", settings: s, moduleRules: [] }).filter((p) => /mark/.test(p));
  return ok.length === 0 && old.length === 2 && /block 100 carries a mark/.test(old[0]) && /rule 101 has no mark/.test(old[1]);
})());
check("a restatement is not an error: a clause that repeats another clause's number passes the check (rules voice 8 is guidance, not a rule)", checkRulebook({ rulesMd: "# R\n\n## 100. A\n\n### 101 One [m]\n**101.1** You can confirm up to 3 proposals a day.\n\n**101.2** You can confirm up to 3 proposals a day.\n", settings: { ...DEFAULT_SETTINGS }, moduleRules: [] }).filter((p) => !/settings\.json|\[setting/.test(p)).length === 0);

console.log("the starter pack's own tests");
{
  const out = execFileSync(process.execPath, ["--test", ...["202", "504", "505", "404", "601", "602", "603", "604", "805", "rulebook"].map((n) => `templates/rules/${n}.test.ts`)], { cwd: ROOT, encoding: "utf8", env: { ...process.env, NO_COLOR: "1" } });
  const n = (k) => Number((new RegExp(`# ${k} (\\d+)`).exec(out) ?? [])[1]);
  check("node --test templates/rules: every test passes", n("fail") === 0 && n("pass") >= 22, `pass ${n("pass")} fail ${n("fail")}`);
}

console.log("rule claims");
const SRC = `/** Doc. @rule 504 */
export function a() {}
// a plain comment above is not a tag
export function b() {}
/**
 * Two claims. @rule 504.1, 505
 */
export const c = async (x) => {
  if (x) { return 1; }
  for (const y of [1]) { y; }
  return [1].map((z) => z);
};
const d = (x) => x * 2;
const notAFunction = (1 + 2) * 3;
export default { /** @rule 202 */
};
const obj = {
  /** @rule 202 */
  hook(ctx, a) {
    if (a) { return 1; }
    return null;
  },
  other(ctx) {
    return \`
  fake(x) {
\`;
  },
};
// function inComment() {}
/* function inBlock() {} */
`;
const fns = findFunctions(SRC);
check("findFunctions finds declarations, const arrows and methods, with their tags, and nothing else (no if/for, no callbacks, no comments, no template text)", J(fns.map((f) => [f.name, f.tags])) === J([["a", ["504"]], ["b", []], ["c", ["504.1", "505"]], ["d", []], ["hook", ["202"]], ["other", []]]), J(fns));
const KNOWN = knownNumbers("# R\n\n## 500. B [majority]\n\n### 504 Moving\n**504.1** a clause\n\n### 505 New\n<!-- ### 999 hidden -->\n");
check("knownNumbers reads blocks, rules and clauses, not comments", J([...KNOWN].sort()) === J(["500", "504", "504.1", "505"]));
check("a function with no @rule tag fails, naming file, line and function", checkFileClaims("f.ts", SRC, KNOWN).some((p) => p === "f.ts:4 b has no @rule tag") && checkFileClaims("f.ts", SRC, KNOWN).some((p) => /d has no @rule tag/.test(p)));
check("a tag that names a rule or clause the RULES.md does not have fails (202 is not in this text), a clause that is there passes", checkFileClaims("f.ts", SRC, KNOWN).some((p) => /hook: @rule 202 is not in RULES\.md/.test(p)) && !checkFileClaims("f.ts", SRC, KNOWN).some((p) => /@rule 504\.2 is not/.test(p)));
check("a claimed file passes, and the claim map lists rule -> file#function, sorted by number", checkFileClaims("f.ts", "/** @rule 504 */\nfunction x() {}\n/** @rule 505, 504 */\nfunction y() {}\n", KNOWN).length === 0 && J(claimMap({ "f.ts": "/** @rule 505, 504 */\nfunction y() {}\n/** @rule 504 */\nfunction x() {}\n" })) === '{"504":["f.ts#x","f.ts#y"],"505":["f.ts#y"]}');
check("a malformed tag (@rule 5, @rule 12345) is refused", checkFileClaims("f.ts", "/** @rule 5 */\nfunction x() {}\n", KNOWN).some((p) => /not a rule number/.test(p)) && checkFileClaims("f.ts", "/** @rule 12345 */\nfunction x() {}\n", KNOWN).some((p) => /not a rule number/.test(p)));

check("a // @rule line comment is not a claim (only a /** */ block is), and a regex literal holding a backtick does not hide the functions after it", (() => {
  const f = findFunctions("// @rule 504\nfunction a() {}\nconst r = /`/;\n/** @rule 504 */\nfunction b() {}\nconst t = `x ${1}`;\nfunction c() {}\n");
  return J(f.map((x) => [x.name, x.tags])) === J([["a", []], ["b", ["504"]], ["c", []]]);
})());
check("property hooks are found: name: (a) => ..., name: async function (...), name: x => ...", J(findFunctions("export default defineRule({\n  /** @rule 504 */\n  actionAllowed: (c, a) => null,\n  afterAction: async function (c) { return []; },\n  spawnTile: c => null,\n});\n").map((f) => [f.name, f.tags.length])) === '[["actionAllowed",1],["afterAction",0],["spawnTile",0]]');
check("hookClaimProblems: a tagged decoy function with the hook's name elsewhere does not stand in for the real hook (`hook: impl`), and a hook with no definition line at all fails closed", (() => {
  const decoy = "/** @rule 202 */\nfunction actionAllowed() {}\nexport default defineRule({\n  rule: 202,\n  actionAllowed: impl,\n});\n";
  const none = "export default defineRule({ rule: 202, ...other });\n";
  return hookClaimProblems("rules/202.ts", decoy, ["actionAllowed"]).length === 1 && hookClaimProblems("rules/202.ts", none, ["actionAllowed"]).length === 1;
})());
check("regexes and division: a regex after return or ( with a quote in it is skipped; division after ) or } is not mistaken for one", (() => {
  const f = findFunctions("function a() { return /'/.test(x); }\nconst d = (a + b) / 2; const e = {} / 3;\nfunction b() { return x / 2 / 3; }\nconst r = [/`/, /\"/];\nfunction c() {}\n");
  return J(f.map((x) => x.name)) === '["a","b","c"]';
})());
check("hookClaimProblems: every hook the LOADED module has must be a tagged function the scan can see (a multi-line signature fails closed)", (() => {
  const ok = hookClaimProblems("rules/504.ts", "export default defineRule({\n  /** @rule 504 */\n  actionAllowed(a) {\n  },\n});\n", ["actionAllowed"]);
  const miss = hookClaimProblems("rules/504.ts", "export default defineRule({\n  /** @rule 504 */\n  actionAllowed(\n    a,\n  ) {\n  },\n});\n", ["actionAllowed"]);
  const untagged = hookClaimProblems("rules/504.ts", "export default defineRule({\n  actionAllowed(a) {\n  },\n});\n", ["actionAllowed"]);
  return ok.length === 0 && miss.length === 1 && /hook actionAllowed has no @rule tag the checker can see/.test(miss[0]) && untagged.length === 1;
})());
{
  const r = runClaimsCheck();
  check("src/engine/ and the starter modules: every function claims a rule that templates/RULES.md has (the strict set)", r.problems.length === 0 && r.strictCount > 40, J(r.problems.slice(0, 5)));
  check("the rest of src/ is only reported: unclaimed functions are listed, not failed", r.unclaimed.length > 0 && r.unclaimed.every((u) => !u.file.startsWith("src/engine/")));
  check("docs/rule-claims-todo.md is up to date (run node scripts/check-rule-claims.mjs --write to regenerate)", readFileSync(pjoin(ROOT, "docs/rule-claims-todo.md"), "utf8") === todoDoc(r));
}

console.log("how rules share a hook");
check("every wired hook declares one combine mode: veto (can-I), sequence (effects), decide (one handler)", J(Object.fromEntries(Object.entries(HOOKS).filter(([, h]) => h.wired).map(([k, h]) => [k, h.mode]))) === '{"actionAllowed":"veto","afterAction":"sequence","spawnTile":"decide","applyOrder":"decide","onEnacted":"sequence","dayEnd":"sequence","championChange":"veto","giveHeart":"veto","giveItem":"veto","actionType":"sequence","applyAction":"sequence","night":"sequence","ending":"decide","placement":"decide","creatureDrawing":"decide","biteAllowed":"veto","giveCreature":"veto","strikeCreature":"veto","strikePlayer":"veto","structureAction":"veto","structureVerbs":"sequence","useItem":"veto","onJoin":"sequence","postNote":"veto","nameItem":"veto","writeSpell":"veto","stepAllowed":"veto","sitePanels":"sequence","moonCondition":"sequence","avatarMarks":"sequence","nightEnd":"sequence"}' && Object.values(HOOKS).every((h) => ["veto", "sequence", "decide"].includes(h.mode)));
check("championChange (402.4): a game with no module for it has no Champion's change (a refusal); with one it is allowed; any module may refuse, with its rule named; a bad answer is a RuleError", (() => {
  const none = assembleRules([one, order]).championChange(ctx, A);
  const yes = assembleRules([one, order, m(402, { championChange: () => null })]).championChange(ctx, A);
  const no = assembleRules([one, order, m(402, { championChange: () => null }), m(406, { championChange: () => refuse("not this Era", 409) })]).championChange(ctx, A);
  const bad = throws(() => assembleRules([one, order, m(402, { championChange: () => ({ status: 409 }) })]).championChange(ctx, A));
  const byPower = assembleRules([one, order, m(402, { championChange: (c, a, p) => (p === "name" ? refuse("no naming", 409) : null) })]);
  const names = byPower.championChange(ctx, A, "name"), changes = byPower.championChange(ctx, A), noneName = assembleRules([one, order]).championChange(ctx, A, "name");
  return none && none.status === 409 && /no Champion's change/.test(none.error) && yes === null && no && no.rule === 406 && no.error === "not this Era" && no.status === 409 && bad instanceof RuleError && bad.rule === 402 && names && names.error === "no naming" && changes === null && /no naming of Eras/.test(noneName.error);
})(), "");
check("giveHeart (603.4): opt-in like championChange: a game with no module for it has no giving of hearts (a refusal); with one, its answer stands, with its rule named; a bad answer is a RuleError", (() => {
  const none = assembleRules([one, order]).giveHeart(ctx, A, "t");
  const yes = assembleRules([one, order, m(603, { giveHeart: () => null })]).giveHeart(ctx, A, "t");
  const no = assembleRules([one, order, m(603, { giveHeart: (c, g, t) => (t === "t" ? refuse("not next to them", 409) : null) })]).giveHeart(ctx, A, "t");
  const bad = throws(() => assembleRules([one, order, m(603, { giveHeart: () => ({ status: 409 }) })]).giveHeart(ctx, A, "t"));
  return none && none.status === 409 && /no giving of hearts/.test(none.error) && yes === null && no && no.rule === 603 && no.error === "not next to them" && bad instanceof RuleError && bad.rule === 603;
})(), "");
check("giveItem (704.1): opt-in: no module → refusal; null allows with its rule; undefined from every module → 'No rule lets you give that'; a refusal wins over an allow; a giver who holds none can't give; a bad answer is a RuleError", (() => {
  const cat = [{ id: "I1", kind: "item", name: "Flower", madeBy: "W4", attrs: {} }];
  const hold = (n) => makeContext({ now: "t", settings: DEFAULT_SETTINGS, catalog: cat, players: [{ ref: "a", x: 0, y: 0, items: n ? { I1: n } : {} }, { ref: "t", x: 1, y: 1 }], tiles: makeTiles([]), rng: seededRng("k") });
  const give = (mods, c = hold(1)) => assembleRules([one, order, ...mods]).giveItem(c, A, "t", "I1");
  const none = give([]);
  const yes = give([m(706, { giveItem: () => null })]);
  const silent = give([m(706, { giveItem: () => undefined })]);
  const refusedWins = give([m(706, { giveItem: () => null }), m(707, { giveItem: () => refuse("not today", 409) })]);
  const otherSilent = give([m(706, { giveItem: (c, g, t, e) => (e === "I1" ? null : undefined) }), m(707, { giveItem: () => undefined })]);
  const empty = give([m(706, { giveItem: () => null })], hold(0));
  const selfGive = assembleRules([one, order, m(706, { giveItem: () => null })]).giveItem(hold(1), A, "a", "I1");
  const bad = throws(() => give([m(706, { giveItem: () => ({ status: 409 }) })]));
  const bad2 = throws(() => give([m(706, { giveItem: () => true })]));
  return none.status === 409 && /no giving of items/.test(none.error) && yes.ok === true && yes.rule === 706 && silent.error === NO_RULE_GIVES && silent.rule === 0 && refusedWins.error === "not today" && refusedWins.rule === 707
    && otherSilent.ok === true && otherSilent.rule === 706 && empty.status === 409 && empty.error === "You have no Flower." && selfGive.status === 409 && selfGive.error === "Give it to another player." && bad instanceof RuleError && bad.rule === 706 && bad2 instanceof RuleError;
})(), "");
check("makeContext (704.1): players carry items (default {}), turn carries given (default []); both frozen", (() => {
  const c = makeContext({ now: "t", settings: DEFAULT_SETTINGS, players: [{ ref: "a", x: 0, y: 0, items: { I1: 2 } }, { ref: "b", x: 1, y: 1 }], turn: { given: [{ entry: "I1", to: "b" }] } });
  const d = makeContext({ now: "t", settings: DEFAULT_SETTINGS, players: [{ ref: "a", x: 0, y: 0 }] });
  return c.players[0].items.I1 === 2 && J(c.players[1].items) === "{}" && c.turn.given[0].to === "b" && J(d.turn.given) === "[]" && Object.isFrozen(c.players[0].items) && Object.isFrozen(c.turn.given);
})(), "");
check("grant (704.1): a validated effect afterAction applies; a bad count, a missing player or entry is refused; ACTION_KINDS has give_item", validateEffect(effects.grant("a", "I1")) === null && validateEffect(effects.grant("a", "I1", 3)) === null && validateEffect({ type: "grant", player: "a", entry: "I1", count: 0 }) !== null && validateEffect({ type: "grant", player: "a", count: 1 }) !== null && validateEffect({ type: "grant", entry: "I1", count: 1 }) !== null && APPLIED_EFFECTS.includes("grant") && ACTION_KINDS.includes("give_item"), "");
{
  // item-grants (704.1): once, onJoin, grant at night
  const mod = (rule, hooks) => ({ rule, ...hooks });
  const base = [mod(107, { applyOrder: (_c, p) => p }), mod(505, { spawnTile: () => null })];
  check("grant's once: a short id is valid, a bad one (upper case, empty, too long, not a string) is refused; effects.grant carries it and leaves it off when not asked",
    validateEffect(effects.grant("a", "I1", 3, { once: "start-pack" })) === null && validateEffect({ ...effects.grant("a", "I1"), once: "Start" }) !== null && validateEffect({ ...effects.grant("a", "I1"), once: "" }) !== null
    && validateEffect({ ...effects.grant("a", "I1"), once: "x".repeat(41) }) !== null && validateEffect({ ...effects.grant("a", "I1"), once: 7 }) !== null && effects.grant("a", "I1", 3, { once: "p" }).once === "p" && !("once" in effects.grant("a", "I1")));
  const joined = assembleRules([...base, mod(708, { onJoin: (_c, p) => [effects.grant(p.ref, "I1", 3, { once: "pack" })] }), mod(709, { onJoin: () => [effects.grant("a", "I2")] })]);
  check("onJoin: every rule's grants in rule order, each tagged with its rule; the player is {ref}; with no module it answers nothing", J(joined.onJoin(ctx, { ref: "b", extra: 1 })) === J([{ type: "grant", player: "b", entry: "I1", count: 3, once: "pack", rule: 708 }, { type: "grant", player: "a", entry: "I2", count: 1, rule: 709 }]) && assembleRules(base).onJoin(ctx, A).length === 0);
  const refused = (f) => { const e = throws(f); return e instanceof RuleError ? e.message : String(e); };
  check("onJoin refuses any effect but grant (points here) and a bad grant, as a RuleError naming the rule",
    /can't be returned by onJoin \(it takes: grant\)/.test(refused(() => assembleRules([...base, mod(708, { onJoin: () => [effects.points("a", 1, "x")] })]).onJoin(ctx, A))) && /708/.test(refused(() => assembleRules([...base, mod(708, { onJoin: () => [effects.points("a", 1, "x")] })]).onJoin(ctx, A)))
    && throws(() => assembleRules([...base, mod(708, { onJoin: () => [{ type: "grant", player: "a", entry: "I1", count: 0 }] })]).onJoin(ctx, A)) instanceof RuleError);
  check("night may return grant (NIGHT_EFFECTS, not an action-only effect); onEnacted and dayEnd still refuse it", NIGHT_EFFECTS.includes("grant")
    && assembleRules([...base, mod(708, { night: () => [effects.grant("a", "I1")] })]).night(ctx, { applied: [] })[0]?.type === "grant"
    && /can't be returned by onEnacted/.test(refused(() => assembleRules([...base, mod(401, { onEnacted: () => [effects.grant("a", "I1")] })]).onEnacted(ctx, {})))
    && /can't be returned by dayEnd/.test(refused(() => assembleRules([...base, mod(402, { dayEnd: () => [effects.grant("a", "I1")] })]).dayEnd(ctx, {}))));
}
check("veto: a refusal names the rule that made it", (() => {
  const r = assembleRules([m(202, { actionAllowed: () => null }), m(504, { actionAllowed: () => refuse("no", 409) }), one, order]).actionAllowed(ctx, A, { kind: "move" });
  return r.rule === 504 && r.status === 409;
})());
check("decide: two handlers for a single-value hook FAIL the assembly (the plan's rule); no precedence is invented until Buster approves one", (() => {
  const e = throws(() => assembleRules([one, order, m(506, { spawnTile: () => null })]));
  return e instanceof RuleSetError && /found 2 \(505, 506\)/.test(e.message);
})());
check("rules never edit each other: a module's hooks are its own functions, and each module is its own rule number", (() => {
  const rs = assembleRules([m(504, { actionAllowed: () => null }), m(202, { actionAllowed: () => null }), one, order]);
  return J(rs.implementers("actionAllowed")) === "[202,504]" && J(rs.modules) === "[107,202,504,505]";
})());
check("worksWith lists, per rule and hook, the other rules that share the hook", J(worksWith({ 202: ["actionAllowed"], 504: ["actionAllowed", "afterAction"], 505: ["spawnTile"] })) === '{"202":{"actionAllowed":[504]},"504":{"actionAllowed":[202]}}');
check("a function claimed by more than 3 rules is reported as a warning (never a failure)", overClaimed("f.ts", "/** @rule 101, 102, 103, 104 */\nfunction big() {}\n/** @rule 101, 102 */\nfunction ok() {}\n").length === 1 && /claimed by 4 rules/.test(overClaimed("f.ts", "/** @rule 101, 102, 103, 104 */\nfunction big() {}\n")[0]) && runClaimsCheck().warnings.length === 0);

console.log("the bundler");
const work = scratchDir("engine-test-");
const FIX = pjoin(ROOT, "tests/fixtures/games/bundled");
const bundle = (env) => { try { bundleGames({ BUNDLE_OUT: pjoin(work, "out-" + Math.random().toString(36).slice(2)), ...env }); return null; } catch (e) { return e; } };
const quiet = (f) => { const l = console.log; console.log = () => {}; try { return f(); } finally { console.log = l; } };
let seq = 0;
const tree = (name, mutate) => { const src = pjoin(work, `src-${name}-${seq++}`); cpSync(FIX, pjoin(src, name), { recursive: true }); mutate?.(pjoin(src, name)); return src; };
const put = (dir, rel, text) => { mkdirSync(pjoin(dir, rel, ".."), { recursive: true }); writeFileSync(pjoin(dir, rel), text); };

{
  const out = pjoin(work, "out-ok");
  const e = quiet(() => bundle({ BUNDLE_OUT: out, GAMES_SOURCE: "tests/fixtures/games" }));
  const gen = existsSync(pjoin(out, "games.ts")) ? readFileSync(pjoin(out, "games.ts"), "utf8") : "";
  check("the fixture game bundles: its tests run and pass, and games.ts holds its text, settings and modules plus the starter pack", e === null && /"bundled": \{ slug: "bundled"/.test(gen) && /export const STARTER/.test(gen) && /modules: \[m0, m1, m2, m3\]/.test(gen) && /fixture game/.test(gen), String(e));
  check("games.ts carries the claim map of the game (rule -> file#function) and of the engine, for rule cards", [/"202\.1":\["rules\/202\.ts#actionAllowed","rules\/504\.ts#actionAllowed"\]/, /"504\.1":\["rules\/504\.ts#afterAction"\]/, /"504\.2":\["rules\/504\.ts#actionAllowed"\]/, /claims: \{[^}]*"505":\["rules\/505\.ts#spawnTile"\]/].every((re) => re.test(gen)) && /ENGINE_CLAIMS: Record<string, string\[\]> = \{.*"505":\["src\/engine\/hooks\.js#spawnTile","src\/engine\/host\.ts#chooseSpawn"\]/.test(gen), gen.slice(gen.indexOf("ENGINE_CLAIMS"), gen.indexOf("ENGINE_CLAIMS") + 300));
  check("the game's modules are copied next to games.ts, where the Worker bundler follows the imports", ["games/bundled/rules/107.ts", "games/bundled/rules/202.ts", "games/bundled/rules/504.ts", "starter/rules/505.ts", "starter/rules/401.ts"].every((f) => existsSync(pjoin(out, f))));
}
const must = (name, env, re) => { const e = quiet(() => bundle(env)); check(name, e instanceof BundleError && re.test(e.message), String(e?.message ?? "no error").slice(0, 300)); };
const gapTree = () => tree("gap", (d) => put(d, "RULES.md", readFileSync(pjoin(d, "RULES.md"), "utf8").replace("**107.1** Passed proposals are applied in the order they were proposed.", "**107.1** Passed proposals are applied in the order they were proposed.\n\n**107.3** A clause that skips 107.2.")));
must("a game before day 1 whose rule skips a clause number fails the build (rule 109.1)", { GAMES_SOURCE: gapTree() }, /the clauses of rule 107 are 107\.1, 107\.3; before day 1 they run from 107\.1 with no gap/);
{
  const dir = pjoin(gapTree(), "gap"), dir2 = pjoin(gapTree(), "gap");   // the build stages the engine into a tree it checks, so each check gets its own
  const strict = (() => { try { quiet(() => checkTree(dir, "gap", { skipTests: true })); return null; } catch (e) { return e; } })();
  const started = (() => { try { quiet(() => checkTree(dir2, "gap", { skipTests: true, started: true })); return null; } catch (e) { return e; } })();
  check("the same gap passes once the game has started (a night was processed, the tag is day-1 or later): a repealed clause leaves its number empty", strict instanceof BundleError && started === null, String(started?.message ?? strict?.message ?? "").slice(0, 300));
}
const textTree = () => tree("text", (d) => put(d, "RULES.md", readFileSync(pjoin(d, "RULES.md"), "utf8").replace("### 503 ", "### 503 ").replace(/(### 503 [^\n]*\n)\*\*503\.1\*\* /, "$1")));
must("a game whose rule has text under its title fails the build, started or not (rule 109.1)", { GAMES_SOURCE: textTree() }, /text under rule 503's title/);
check("...and also when the game has started", (() => { try { quiet(() => checkTree(pjoin(textTree(), "text"), "text", { skipTests: true, started: true })); return false; } catch (e) { return e instanceof BundleError && /text under rule 503/.test(e.message); } })());
must("a module that calls fetch fails the build, with the file and line", { GAMES_SOURCE: tree("bad", (d) => put(d, "rules/202.ts", `import { defineRule } from "promptocracy/engine";\nexport default defineRule({ rule: 202, actionAllowed() { return fetch("https://x"); } });`)) }, /lint failed[\s\S]*bad[\s\S]*rules\/202\.ts: line \d+ of the code uses "fetch"/);
must("a module that imports a foreign package fails the build", { GAMES_SOURCE: tree("bad", (d) => put(d, "rules/504.ts", `import fs from "node:fs";\n` + readFileSync(pjoin(FIX, "rules/504.ts"), "utf8"))) }, /imports "node:fs"/);
must("game.json that lists a module rules/ does not hold (or holds one it does not list) fails the build", { GAMES_SOURCE: tree("bad", (d) => put(d, "game.json", `{ "engine": 1, "modules": [202, 504] }`)) }, /lists modules \[202,504\] but rules\/ holds \[107,202,504,505\]/);
must("a game that needs another engine version fails the build", { GAMES_SOURCE: tree("bad", (d) => put(d, "game.json", `{ "engine": 2, "modules": [202, 504, 505] }`)) }, /engine 2, this platform runs engine 1/);
must("a game with no game.json fails the build", { GAMES_SOURCE: tree("bad", (d) => execFileSync("mv", [pjoin(d, "game.json"), pjoin(work, "moved-" + seq++)])) }, /game\.json is missing/);
must("two spawn rules (or none) fail the build", { GAMES_SOURCE: tree("bad", (d) => put(d, "rules/504.ts", readFileSync(pjoin(FIX, "rules/504.ts"), "utf8").replace("/** @rule 504.1 */\n  afterAction(", "/** @rule 504.1 */\n  spawnTile() { return null; },\n  /** @rule 504.1 */\n  afterAction("))) }, /spawnTile needs exactly one rule to implement it, found 2/);
must("text, settings and modules out of step fail the build (a [setting] the file lacks)", { GAMES_SOURCE: tree("bad", (d) => put(d, "RULES.md", readFileSync(pjoin(FIX, "RULES.md"), "utf8").replace("[setting: max_players]", "[setting: max_players] [setting: board.nope]"))) }, /names \[setting: board\.nope\]/);
must("a module file named for another rule than it implements fails the build", { GAMES_SOURCE: tree("bad", (d) => put(d, "rules/202.ts", readFileSync(pjoin(FIX, "rules/202.ts"), "utf8").replace("rule: 202", "rule: 203"))) }, /rules\/202\.ts must default-export defineRule\(\{ rule: 202/);
must("a game whose own tests fail does not bundle, and the failing output is in the message", { GAMES_SOURCE: tree("bad", (d) => put(d, "rules/202.test.ts", `import { test } from "node:test";\nimport assert from "node:assert/strict";\ntest("fails on purpose", () => assert.equal(1, 2));\n`)) }, /tests fail against this engine[\s\S]*fails on purpose/);
must("a game with no tests does not bundle", { GAMES_SOURCE: tree("bad", (d) => { for (const f of ["107.test.ts", "202.test.ts", "505.test.ts", "rulebook.test.ts"]) execFileSync("mv", [pjoin(d, "rules", f), pjoin(work, "moved-" + seq++)]); }) }, /no tests/);
must("a settings.json that is not valid fails the build", { GAMES_SOURCE: tree("bad", (d) => put(d, "settings.json", J({ ...DEFAULT_SETTINGS, "board.chart_radius": 99 }))) }, /board\.chart_radius/);
must("a module function with no @rule tag fails the build, naming file, line and function", { GAMES_SOURCE: tree("bad", (d) => put(d, "rules/505.ts", readFileSync(pjoin(FIX, "rules/505.ts"), "utf8").replace("  /** @rule 505 */\n", ""))) }, /rule claims failed[\s\S]*rules\/505\.ts:\d+ spawnTile has no @rule tag/);
must("a tag that names a rule the game's RULES.md does not have fails the build", { GAMES_SOURCE: tree("bad", (d) => put(d, "rules/505.ts", readFileSync(pjoin(FIX, "rules/505.ts"), "utf8").replace("@rule 505", "@rule 599"))) }, /spawnTile: @rule 599 is not in RULES\.md/);
must("a game whose rules/ holds a stray file (a helper, a script) fails the build", { GAMES_SOURCE: tree("bad", (d) => put(d, "rules/helper.ts", "export const x = 1;\n")) }, /rules\/ may hold only rule modules/);
must("a TEST that imports node:fs fails the build (tests run on the build machine and may not read files or the network)", { GAMES_SOURCE: tree("bad", (d) => put(d, "rules/202.test.ts", `import { test } from "node:test";\nimport { readFileSync } from "node:fs";\ntest("x", () => { readFileSync("/etc/hosts"); });\n`)) }, /imports "node:fs"; a test may import only/);
must("a symlink anywhere in a game fails the build (RULES.md -> a file outside the game would be published)", { GAMES_SOURCE: tree("bad", (d) => { execFileSync("mv", [pjoin(d, "RULES.md"), pjoin(work, "moved-" + seq++)]); execFileSync("ln", ["-s", "/etc/hosts", pjoin(d, "RULES.md")]); }) }, /is a symlink/);
must("a rule test file that runs no tests fails the build (a rule ships with tests that prove it)", { GAMES_SOURCE: tree("bad", (d) => put(d, "rules/505.test.ts", `import { test } from "node:test";\n`)) }, /505\.test\.ts ran no tests/);
must("WORKERS_CI refuses the local-run knobs (GAMES_SOURCE would swap in other code)", { WORKERS_CI: "1", GAMES_SOURCE: "tests/fixtures/games" }, /GAMES_SOURCE is set in a Workers Builds build/);
check("a game may carry AGENTS.md and CLAUDE.md at its top level (agent docs; never bundled)", (() => {
  const out = pjoin(work, "out-agents");
  const err = quiet(() => bundle({ BUNDLE_OUT: out, GAMES_SOURCE: tree("agents", (d) => { put(d, "AGENTS.md", "# notes\n"); put(d, "CLAUDE.md", "@AGENTS.md\n"); }) }));
  return err === null && !/AGENTS\.md|@AGENTS/.test(readFileSync(pjoin(out, "games.ts"), "utf8"));
})());
check("the game's claims also say what each rule works with: 202 shares actionAllowed with 504", (() => {
  const out = pjoin(work, "out-ww");
  quiet(() => bundle({ BUNDLE_OUT: out, GAMES_SOURCE: "tests/fixtures/games" }));
  return /worksWith: \{"202":\{"actionAllowed":\[504\]\},"504":\{"actionAllowed":\[202\]\}\}/.test(readFileSync(pjoin(out, "games.ts"), "utf8"));
})());
// A running `wrangler dev` watches src/generated and reloads its Worker on any change there. Every wrangler start runs
// this build, and tests run concurrently on one checkout, so a build that deletes and recreates the folder (or rewrites
// identical files) made every other running server reload mid-test: a fetch landing then failed ("fetch failed").
check("a rebuild with the same inputs leaves src/generated untouched (same folder, same files, same mtimes); a changed input rewrites only what changed", (() => {
  const out = pjoin(work, "out-idem");
  const snap = () => { const o = {}; for (const f of ["", "games.ts", "starter", "starter/rules", "starter/rules/505.ts", "games/bundled/rules/202.ts"]) { const st = statSync(pjoin(out, f)); o[f] = `${st.ino}:${st.mtimeMs}`; } return o; };
  quiet(() => bundle({ BUNDLE_OUT: out, GAMES_SOURCE: "tests/fixtures/games" }));
  const before = snap();
  const old = new Date(Date.now() - 60_000);
  for (const f of ["games.ts", "starter/rules/505.ts", "games/bundled/rules/202.ts", "starter", ""]) utimesSync(pjoin(out, f), old, old); // age them, so a rewrite shows
  const aged = snap();
  quiet(() => bundle({ BUNDLE_OUT: out, GAMES_SOURCE: "tests/fixtures/games" }));
  const same = J(snap()) === J(aged) && Object.keys(before).every((k) => before[k].split(":")[0] === aged[k].split(":")[0]);
  writeFileSync(pjoin(out, "stale.ts"), "x"); // a file the build no longer produces is removed
  quiet(() => bundle({ BUNDLE_OUT: out, GAMES_SOURCE: "tests/fixtures/games" }));
  const { "": _, ...files } = snap(), { "": __, ...filesAged } = aged; // the folder's own mtime moved with stale.ts
  return same && !existsSync(pjoin(out, "stale.ts")) && J(files) === J(filesAged);
})());
// The harness's d1() blocks the event loop (execFileSync of `wrangler d1 execute`, seconds each under load). After a
// blocking gap past ~15 s the next fetch to `wrangler dev` failed at once with ECONNRESET ("fetch failed") though the
// server was fine: the client reused a pooled keep-alive socket the server had dropped (the moderator suite, 2026-11-20;
// a 16 s `sleep` between two fetches reproduced it, `connection: close` cured it). tests/lib.mjs makes every test fetch
// send `connection: close`, so no socket outlives its request. A mock server cannot reproduce the drop, so this checks
// what the server sees.
check("every test fetch asks the server to close the connection after the response (no pooled socket to go stale during a blocking d1 call)", await (async () => {
  const { createServer } = await import("node:http");
  let seen = null;
  const srv = createServer((req, res) => { seen = req.headers.connection; res.end("ok"); });
  await new Promise((r) => srv.listen(0, "127.0.0.1", r));
  const url = `http://127.0.0.1:${srv.address().port}/`;
  try {
    await (await fetch(url)).text();
    const plain = seen;
    await (await fetch(new Request(url, { headers: { "x-a": "1" } }), { headers: { "x-b": "2" } })).text();
    return plain === "close" && seen === "close";
  } finally { srv.close(); }
})());
must("a node_modules folder in a game fails the build (the build links its own engine; a game must not supply one)", { GAMES_SOURCE: tree("bad", (d) => put(d, "node_modules/promptocracy/package.json", `{"name":"promptocracy","exports":{"./engine":"./e.js","./engine/testing":"./e.js"}}`)) }, /top level may hold only[\s\S]*not node_modules/);
must("any other unknown top-level file fails the build too", { GAMES_SOURCE: tree("bad", (d) => put(d, "build.mjs", "export const x = 1;\n")) }, /not build\.mjs/);
must("a hook written in a shape the claim scan cannot see fails the build, naming the hook", { GAMES_SOURCE: tree("bad", (d) => put(d, "rules/505.ts", readFileSync(pjoin(FIX, "rules/505.ts"), "utf8").replace("spawnTile(ctx, candidates) {", "spawnTile(\n    ctx,\n    candidates,\n  ) {"))) }, /hook spawnTile has no @rule tag the checker can see/);
{
  mkdirSync(pjoin(work, "sandbox"), { recursive: true }); const probe = realpathSync(pjoin(work, "sandbox"));
  writeFileSync(pjoin(probe, "p.mjs"), `const out = {};\nconst t = (k, f) => { try { f(); out[k] = "ALLOWED"; } catch (e) { out[k] = e.code ?? "other"; } };\nconst fs = process.getBuiltinModule("fs");\nt("read-etc", () => fs.readFileSync("/etc/hosts"));\nt("read-proc", () => fs.readFileSync("/proc/self/environ"));\nt("write", () => fs.writeFileSync(${J(pjoin(work, "sandbox-wrote.txt"))}, "x"));\nt("child", () => process.getBuiltinModule("child_process").execSync("echo hi"));\nt("worker", () => new (process.getBuiltinModule("worker_threads").Worker)("1", { eval: true }));\nt("read-own", () => fs.readFileSync("p.mjs"));\nconsole.log(JSON.stringify(out));\n`);
  const r = runSandboxed([pjoin(probe, "p.mjs")], probe, "probe");
  const o = r.ok ? JSON.parse(r.stdout) : {};
  check("game code runs sandboxed: it can read its own folder, and cannot read other files (/etc, /proc), write a file, start a process or a worker", o["read-own"] === "ALLOWED" && ["read-etc", "read-proc", "write", "child", "worker"].every((k) => o[k] === "ERR_ACCESS_DENIED") && !existsSync(pjoin(work, "sandbox-wrote.txt")), r.out.slice(0, 400));
}
must("a package.json that names itself promptocracy (or maps exports/imports) would replace the engine: it fails the build", { GAMES_SOURCE: tree("bad", (d) => put(d, "package.json", `{"name":"promptocracy","type":"module","exports":{"./engine":"./docs/fake.js"}}`)) }, /package\.json may not be named promptocracy/);
const escapeTest = (assertion) => `import { test } from "node:test";\nimport assert from "node:assert/strict";\nconst j = (...a: string[]) => a.join("");\nconst F = (0 as any)[j("con", "structor")][j("con", "structor")];\ntest("a run-time-built name gets a handle; what can it reach?", () => {\n  const p = F("return " + j("pro", "cess"))();\n  const fs = p.getBuiltinModule("fs");\n${assertion}\n});\n`;
must("game code that gets past the lint by building names at run time still cannot read the platform checkout (the build fails if it can)", { GAMES_SOURCE: tree("bad", (d) => put(d, "rules/202.test.ts", escapeTest(`  assert.ok(fs.readFileSync(${J(pjoin(ROOT, "wrangler.toml"))}, "utf8"), "read the platform's wrangler.toml");\n  assert.ok(fs.readdirSync("node_modules/promptocracy/..").length);`))) }, /the game's tests fail against this engine[\s\S]*read the platform's wrangler\.toml|ERR_ACCESS_DENIED/);
check("and what it can see of the engine is only the staged copy: no .git, no .dev.vars, no wrangler.toml, no node_modules beside it", quiet(() => bundle({ GAMES_SOURCE: tree("bad", (d) => put(d, "rules/202.test.ts", escapeTest(`  assert.deepEqual(fs.readdirSync("node_modules/promptocracy").sort(), ["package.json", "scripts", "src"]);\n  assert.throws(() => fs.readFileSync(${J(pjoin(ROOT, "wrangler.toml"))}, "utf8"), /ERR_ACCESS_DENIED|Access to this API has been restricted/);\n  assert.throws(() => fs.writeFileSync("rules/x.txt", "x"));\n  assert.throws(() => p.getBuiltinModule("child_process").execSync("echo hi"));`))) })) === null);
check("BUNDLE_SKIP_TESTS=1 skips the game's tests (and only the tests: the lint and the checks still run)", quiet(() => bundle({ BUNDLE_SKIP_TESTS: "1", GAMES_SOURCE: tree("bad", (d) => put(d, "rules/202.test.ts", `import { test } from "node:test";\ntest("x", () => { throw new Error("no"); });\n`)) })) === null);
{
  process.env.PROMPTOCRACY_TEST_SECRET = "hunter2";
  process.env.CLOUDFLARE_API_TOKEN = "cf-token";
  const probe = pjoin(work, "probe.mjs");
  writeFileSync(probe, "console.log(JSON.stringify([process.env.PROMPTOCRACY_TEST_SECRET, process.env.CLOUDFLARE_API_TOKEN, Object.keys(process.env).sort()]));\n");
  const r = runNode([probe], work, "probe");
  delete process.env.PROMPTOCRACY_TEST_SECRET; delete process.env.CLOUDFLARE_API_TOKEN;
  const [a, b, keys] = JSON.parse(r.stdout);
  check("game code runs with a scrubbed environment: no token or secret of the build reaches the child (only PATH, HOME, NODE_ENV, LANG, NO_COLOR)", r.ok && a === null && b === null && !r.stdout.includes("hunter2") && !r.stdout.includes("cf-token") && keys.filter((k) => !k.startsWith("__")).every((k) => ["HOME", "LANG", "NODE_ENV", "NO_COLOR", "PATH"].includes(k)), r.stdout);
}

console.log("fetching a game: the latest day-N tag of a git remote");
{
  const base = pjoin(work, "remote"), repo = pjoin(base, "owner", "game");
  mkdirSync(repo, { recursive: true });
  const g = (...a) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.test", "-c", "commit.gpgsign=false", "-c", "tag.gpgsign=false", ...a], { cwd: repo, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  g("init", "-q", "-b", "main");
  cpSync(FIX, repo, { recursive: true });
  unlinkSync(pjoin(repo, "rules-history.json"));   // the fixture's own file (for the browser test) would be stale in this repo's log; a game with no file is bundled with the history its log gives
  const sha = {};
  const commit = (msg) => { g("add", "-A"); g("commit", "-q", "-m", msg); return g("rev-parse", "HEAD").trim(); };
  sha.d0 = commit("day 0"); g("tag", "day-0");
  put(repo, "RULES.md", readFileSync(pjoin(repo, "RULES.md"), "utf8") + "\nAdded on day 2.\n"); sha.d2 = commit("day 2"); g("tag", "-a", "-m", "day 2", "day-2");
  put(repo, "RULES.md", readFileSync(pjoin(repo, "RULES.md"), "utf8") + "\nAdded on day 10.\n"); sha.d10 = commit("day 10"); g("tag", "day-10");
  g("tag", "day-x"); g("tag", "not-a-day");
  put(repo, "RULES.md", readFileSync(pjoin(repo, "RULES.md"), "utf8") + "\nUntagged work on main.\n"); commit("after day 10");
  const manifest = pjoin(work, "manifest.json");
  writeFileSync(manifest, J({ engine: 1, games: { "rickshaw-1": { repo: "owner/game" } } }));
  check("a tag with more than 6 digits is not a day (day-99999999999999999999999 cannot become 1e+23 and block every deploy)", (() => { g("tag", "day-99999999999999999999999"); return latestDayTag(`file://${repo}`).day === 10; })());
  check("latestDayTag picks the highest NUMBER (day-10 beats day-2), ignores day-x and other tags", latestDayTag(`file://${repo}`).tag === "day-10" && latestDayTag(`file://${repo}`).day === 10);
  {
    // Setup revisions: before day 1 the starter rules are edited directly and tagged day-0.K (tags never move).
    const srepo = pjoin(base, "owner", "setup");
    mkdirSync(srepo, { recursive: true });
    const sg = (...a) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.test", "-c", "commit.gpgsign=false", "-c", "tag.gpgsign=false", ...a], { cwd: srepo, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
    sg("init", "-q", "-b", "main"); cpSync(FIX, srepo, { recursive: true }); sg("add", "-A"); sg("commit", "-q", "-m", "setup");
    for (const t of ["day-0", "day-0.1", "day-0.2", "day-0.10", "day-0.01", "day-0.0", "day-00", "day-0.99999"]) sg("tag", t);
    const s1 = latestDayTag(`file://${srepo}`);
    check("setup revisions: day-0.10 beats day-0.2 and day-0 (by number); day-0.01, day-0.0, day-00 and a 5-digit revision are ignored", s1.tag === "day-0.10" && s1.day === 0, J(s1));
    sg("tag", "day-1");
    check("the first real day beats every setup revision: once day 1 is tagged, day-1 is what the build fetches", latestDayTag(`file://${srepo}`).tag === "day-1" && latestDayTag(`file://${srepo}`).day === 1);
    for (const t of ["day-1.0", "day-01.1"]) sg("tag", t);
    check("a misspelled reconcile revision (day-1.0, day-01.1) is ignored", latestDayTag(`file://${srepo}`).tag === "day-1");
    sg("tag", "day-1.2");
    check("a reconcile revision (rule 107.7): day-1.2 beats day-1, and is still day 1", latestDayTag(`file://${srepo}`).tag === "day-1.2" && latestDayTag(`file://${srepo}`).day === 1);
    sg("tag", "day-2");
    check("and the next day beats it", latestDayTag(`file://${srepo}`).tag === "day-2");
  }
  const out = pjoin(work, "out-git");
  const e = quiet(() => bundle({ BUNDLE_OUT: out, GAMES_MANIFEST: manifest, GAMES_GIT_BASE: `file://${base}` }));
  const gen = existsSync(pjoin(out, "games.ts")) ? readFileSync(pjoin(out, "games.ts"), "utf8") : "";
  check("the manifest game is fetched at day-10, not at main: day 10, that tag's commit, its text without the untagged work", e === null && /"rickshaw-1": \{ slug: "rickshaw-1", repo: "owner\/game", tag: "day-10", day: 10, sha: "[0-9a-f]{40}"/.test(gen) && gen.includes(sha.d10) && gen.includes("Added on day 10") && !gen.includes("Untagged work"), String(e));
  check("the bundle never carries the .git folder of the fetched repo", !existsSync(pjoin(out, "games", "rickshaw-1", ".git")));
  writeFileSync(manifest, J({ engine: 1, games: { "rickshaw-1": { repo: "owner/missing" } } }));
  must("a game whose repo cannot be reached fails the build (no half bundle, no silent fallback)", { GAMES_MANIFEST: manifest, GAMES_GIT_BASE: `file://${base}` }, /could not list the tags/);
  const bare = pjoin(base, "owner", "untagged"); mkdirSync(bare, { recursive: true }); execFileSync("git", ["init", "-q", bare]);
  writeFileSync(manifest, J({ engine: 1, games: { "rickshaw-1": { repo: "owner/untagged" } } }));
  must("a game with no day-N tag yet fails the build and says to tag it first", { GAMES_MANIFEST: manifest, GAMES_GIT_BASE: `file://${base}` }, /no day-N tag yet\. Tag the game's main/);
  writeFileSync(manifest, J({ engine: 1, games: { "Bad Slug": { repo: "owner/game" } } }));
  must("a manifest slug or repo that is malformed fails the build", { GAMES_MANIFEST: manifest, GAMES_GIT_BASE: `file://${base}` }, /slug .* is not valid/);
  writeFileSync(manifest, J({ engine: 1, games: { ok: { repo: "../etc/passwd" } } }));
  must("a manifest repo with .. in it fails the build", { GAMES_MANIFEST: manifest, GAMES_GIT_BASE: `file://${base}` }, /must look like owner\/name/);
  writeFileSync(manifest, J({ engine: 2, games: {} }));
  must("a manifest for another engine version fails the build", { GAMES_MANIFEST: manifest }, /engine 2/);
}
console.log("the day: midnights in the game's time zone, the lock, End turn");
{
  const LA = "America/Los_Angeles", H = 3600_000;
  const iso = (ms) => new Date(ms).toISOString();
  check("an ordinary Los Angeles day is 24 h, midnight to midnight local time (PST is UTC-8)",
    iso(startOfDate(LA, "2026-01-15")) === "2026-01-15T08:00:00.000Z" && startOfDate(LA, "2026-01-16") - startOfDate(LA, "2026-01-15") === 24 * H);
  check("the spring-forward day (2026-03-08) is 23 h: it starts at 08:00Z (PST) and ends at 07:00Z (PDT)",
    iso(startOfDate(LA, "2026-03-08")) === "2026-03-08T08:00:00.000Z" && iso(startOfDate(LA, "2026-03-09")) === "2026-03-09T07:00:00.000Z" && startOfDate(LA, "2026-03-09") - startOfDate(LA, "2026-03-08") === 23 * H);
  check("the fall-back day (2026-11-01) is 25 h: it starts at 07:00Z (PDT) and ends at 08:00Z (PST)",
    iso(startOfDate(LA, "2026-11-01")) === "2026-11-01T07:00:00.000Z" && iso(startOfDate(LA, "2026-11-02")) === "2026-11-02T08:00:00.000Z" && startOfDate(LA, "2026-11-02") - startOfDate(LA, "2026-11-01") === 25 * H);
  check("nextMidnight: from any moment of a DST day the next midnight is that day's end; a moment exactly at midnight belongs to the new day",
    iso(nextMidnight(LA, Date.parse("2026-03-08T12:00:00Z"))) === "2026-03-09T07:00:00.000Z" && iso(nextMidnight(LA, Date.parse("2026-11-01T23:59:00-08:00"))) === "2026-11-02T08:00:00.000Z" &&
    iso(nextMidnight(LA, Date.parse("2026-03-09T07:00:00Z"))) === "2026-03-10T07:00:00.000Z" && iso(nextMidnight(LA, Date.parse("2026-03-09T06:59:59.999Z"))) === "2026-03-09T07:00:00.000Z");
  check("a zone whose clocks jump AT midnight (Havana, 2026-03-08 00:00 -> 01:00): the day starts the moment the date begins, and is 23 h",
    localDate("America/Havana", startOfDate("America/Havana", "2026-03-08")) === "2026-03-08" && localDate("America/Havana", startOfDate("America/Havana", "2026-03-08") - 60_000) === "2026-03-07" &&
    startOfDate("America/Havana", "2026-03-09") - startOfDate("America/Havana", "2026-03-08") === 23 * H);
  check("a zone whose clocks fall back AT midnight (Beirut, 2026-10-25 00:00 -> 23:00 the day before): Saturday is 25 h, and Sunday begins the first moment its date is reached",
    startOfDate("Asia/Beirut", "2026-10-25") - startOfDate("Asia/Beirut", "2026-10-24") === 25 * H && localDate("Asia/Beirut", startOfDate("Asia/Beirut", "2026-10-25") - 60_000) === "2026-10-24" &&
    (() => { const s = startOfDate("Asia/Beirut", "2026-10-25"); for (let t = s - 26 * H; t < s; t += 60_000) if (localDate("Asia/Beirut", t) >= "2026-10-25") return false; return true; })());
  check("other zones: Tokyo (UTC+9, no DST), Kiritimati (UTC+14) and Pago Pago (UTC-11) midnights", iso(startOfDate("Asia/Tokyo", "2026-06-01")) === "2026-05-31T15:00:00.000Z" &&
    iso(startOfDate("Pacific/Kiritimati", "2026-06-01")) === "2026-05-31T10:00:00.000Z" && iso(startOfDate("Pacific/Pago_Pago", "2026-06-01")) === "2026-06-01T11:00:00.000Z");
  check("calendar arithmetic crosses months, years and leap days", addDays("2026-12-31", 1) === "2027-01-01" && addDays("2028-02-28", 1) === "2028-02-29" && addDays("2026-03-01", -1) === "2026-02-28");
  const day = { n: 3, status: "open", ends_at: "2026-03-09T07:00:00.000Z" };
  const end = Date.parse(day.ends_at), game = { status: "playing", phase: "open" };
  check("the lock is exact: open 1 ms before midnight, locked AT midnight and 1 s after, by the clock alone (the flag still says open)",
    dayGate(game, day, null, end - 1) === null && J(dayGate(game, day, null, end)) === J({ status: 423, error: lockMessage(3), processing_day: 3 }) && dayGate(game, day, null, end + 1000)?.status === 423);
  check("the lock message names the day being processed", lockMessage(3) === "The players are sleeping. Chalant is processing day 3; play resumes when it's done.");
  check("the lock also holds by the flag: the game locked, or the day no longer open, even before midnight",
    isLocked({ phase: "locked" }, day, end - H) && isLocked(game, { ...day, status: "locked" }, end - H) && isLocked(game, { ...day, status: "processing" }, end - H) && !isLocked(game, day, end - H));
  check("End turn is final: an ended turn is refused (409) for the rest of the day, and the lock (423) still comes first at midnight",
    J(dayGate(game, day, { moved_at: null, ended_at: "2026-03-08T20:00:00Z" }, end - H)) === J({ status: 409, error: "Your turn has ended for today." }) && dayGate(game, day, { ended_at: "x" }, end).status === 423);
  check("before the game starts (setup, or no day yet) and after it is over, every write is refused (409)",
    /not started/.test(dayGate({ status: "setup" }, null, null, 0).error) && /not started/.test(dayGate(game, null, null, 0).error) && dayGate({ status: "over" }, day, null, 0).error === "The game is over.");
  check("game.timezone is a setting (default America/Los_Angeles), validated as a real IANA zone, and OPTIONAL: a game's settings.json tagged before it existed still validates",
    DEFAULT_SETTINGS["game.timezone"] === LA && validTimeZone("Europe/Oslo") && !validTimeZone("Mars/Olympus") && !validTimeZone("") && !validTimeZone(5) &&
    OPTIONAL_SETTINGS.includes("game.timezone") && (() => { const { ["game.timezone"]: _, ...old } = DEFAULT_SETTINGS; return validateSettings(old).length === 0; })() &&
    validateSettings({ ...DEFAULT_SETTINGS, "game.timezone": "Nowhere/Land" }).length === 1 && getSettings({ "game.timezone": "Nowhere/Land" })["game.timezone"] === LA && getSettings({ "game.timezone": "Asia/Tokyo" })["game.timezone"] === "Asia/Tokyo");
}

console.log("built entries are placed, structures, a creature's drawing, protected bites (rules 701.5, 701.1, 602.5)");
{
  const t = (x, y) => ({ x, y, z: 0 });
  const grid = makeTiles([0, 1, 2, 3].flatMap((x) => [0, 1, 2, 3].map((y) => ({ x, y, z: 0 }))));
  const cat = [{ id: "S1", kind: "structure", attrs: { size: { w: 2, h: 2 }, refuge: true } }, { id: "S2", kind: "structure", attrs: {} }, { id: "S3", kind: "structure", attrs: { size: { w: 1, h: 1 } } }, { id: "C2", kind: "creature", attrs: { hearts: 3 } }];
  const P = (ref, x, y) => ({ ref, x, y, z: 0, hearts: 3, state: "living", deadDay: null });
  const board = (e, o = {}) => applyBoard({ n: 4, effects: e, players: o.players ?? [], creatures: o.creatures ?? [], catalog: cat, tiles: o.tiles ?? grid, nextId: 1, structures: o.structures ?? [] });
  const err = (e, o) => { try { board(e, o); return ""; } catch (x) { return x.message; } };
  check("placement: place validates its fields, is a night effect only, and the constructor makes it", validateEffect(effects.place("S1", t(0, 0))) === null && validateEffect({ type: "place", entry: "S1" }) !== null && validateEffect({ type: "place", tile: t(0, 0) }) !== null
    && validateEffect(effects.place("S1", { x: 0, y: 0 })) === null && J(effects.place("S1", { x: 1, y: 2 })) === J({ type: "place", entry: "S1", tile: { x: 1, y: 2, z: 0 } }));
  const r = board([effects.place("S1", t(1, 1))]);
  check("applyBoard place: a 2x2 structure lands on its 4 tiles, with the op the host writes; it blocks nothing, a creature may appear on it and a piece stand on it",
    r.ops[0].op === "place" && r.ops[0].w === 2 && r.ops[0].h === 2 && r.ops[0].x === 1 && r.structures.length === 1
    && board([effects.place("S1", t(1, 1)), effects.appear("C2", t(2, 2))]).creatures.length === 1 && board([effects.place("S1", t(1, 1))], { players: [], structures: [] }).players.length === 0);
  check("applyBoard place: an uncharted tile in the footprint, a piece or creature on any tile, another structure under it, a non-structure entry, a structure with no size and an unknown entry all throw",
    /not charted/.test(err([effects.place("S1", t(3, 3))])) && /occupied/.test(err([effects.place("S1", t(0, 0))], { players: [P("a", 1, 1)] })) && /occupied/.test(err([effects.place("S1", t(0, 0))], { creatures: [{ id: 9, entry: "C2", x: 0, y: 1, z: 0, hearts: 3, restsNight: null }] }))
    && /under another structure/.test(err([effects.place("S1", t(0, 0)), effects.place("S1", t(1, 1))])) && /under another structure/.test(err([effects.place("S1", t(0, 0))], { structures: [{ entry: "S1", x: 1, y: 1, z: 0, w: 2, h: 2 }] }))
    && /not a structure/.test(err([effects.place("C2", t(0, 0))])) && /no size/.test(err([effects.place("S2", t(0, 0))])) && /no catalog entry/.test(err([effects.place("S9", t(0, 0))])));
  // the remove effect (701.5): a structure leaves the board; its target is a typed ref
  const lodge = { entry: "S1", x: 1, y: 1, z: 0, w: 2, h: 2 };
  const rm = board([effects.remove({ structure: 7 })], { structures: [{ id: 7, ...lodge }] });
  check("remove: validates a {structure: int} target only (no other key, no string id, no missing target); the constructor makes it; it is an afterAction and a night effect, and onEnacted refuses it",
    validateEffect(effects.remove({ structure: 7 })) === null && validateEffect({ type: "remove" }) !== null && validateEffect({ type: "remove", target: { structure: "7" } }) !== null && validateEffect({ type: "remove", target: { thing: 7 } }) !== null
    && validateEffect({ type: "remove", target: { structure: 7, thing: 1 } }) !== null && J(effects.remove({ structure: 7 })) === J({ type: "remove", target: { structure: 7 } }) && APPLIED_EFFECTS.includes("remove") && NIGHT_EFFECTS.includes("remove"));
  check("applyBoard remove: the structure leaves the result, with the op the host writes (its entry and tile); a structure not on the board, or one removed twice, throws",
    rm.structures.length === 0 && J(rm.ops) === J([{ op: "remove", structure: 7, entry: "S1", x: 1, y: 1, z: 0, w: 2, h: 2, fresh: false }])
    && /no structure 9 on the board/.test(err([effects.remove({ structure: 9 })], { structures: [{ id: 7, ...lodge }] })) && /no structure 7 on the board/.test(err([effects.remove({ structure: 7 }), effects.remove({ structure: 7 })], { structures: [{ id: 7, ...lodge }] })));
  // place under a piece (701.5, P43): an option of ONE placement, 1x1 only, never over another structure
  check("place under: the constructor adds under only when asked; validate takes under: true only (not false, not a string); it is still a night effect",
    J(effects.place("S3", t(1, 1), { under: true })) === J({ type: "place", entry: "S3", tile: { x: 1, y: 1, z: 0 }, under: true }) && J(effects.place("S3", t(1, 1))) === J({ type: "place", entry: "S3", tile: { x: 1, y: 1, z: 0 } })
    && validateEffect(effects.place("S3", t(1, 1), { under: true })) === null && validateEffect({ type: "place", entry: "S3", tile: t(1, 1), under: false }) !== null && validateEffect({ type: "place", entry: "S3", tile: t(1, 1), under: "yes" }) !== null && NIGHT_EFFECTS.includes("place"));
  const under = board([effects.place("S3", t(1, 1), { under: true })], { players: [P("a", 1, 1)], creatures: [{ id: 9, entry: "C2", x: 2, y: 2, z: 0, hearts: 3, restsNight: null }] });
  check("applyBoard place under: a 1x1 structure lands on the tile a piece stands on (op written, piece unmoved) and on the tile a creature stands on; without under the same placement still throws",
    under.structures.length === 1 && under.ops[0].op === "place" && under.players[0].x === 1 && board([effects.place("S3", t(2, 2), { under: true })], { creatures: [{ id: 9, entry: "C2", x: 2, y: 2, z: 0, hearts: 3, restsNight: null }] }).structures.length === 1
    && /occupied/.test(err([effects.place("S3", t(1, 1))], { players: [P("a", 1, 1)] })));
  check("applyBoard place under: a 2x2 structure refuses under, an uncharted tile still throws, and a structure already on the tile still refuses (never two on one tile), even with a piece there",
    /only a 1 by 1 structure may be placed under a piece/.test(err([effects.place("S1", t(0, 0), { under: true })], { players: [P("a", 0, 0)] })) && /not charted/.test(err([effects.place("S3", t(4, 4), { under: true })]))
    && /under another structure/.test(err([effects.place("S3", t(1, 1), { under: true })], { players: [P("a", 1, 1)], structures: [{ entry: "S3", x: 1, y: 1, z: 0, w: 1, h: 1 }] })) && /under another structure/.test(err([effects.place("S3", t(1, 1), { under: true }), effects.place("S3", t(1, 1), { under: true })], { players: [P("a", 1, 1)] })));
  const tonight = board([effects.place("S1", t(0, 0)), effects.remove({ structure: -1 })], { structures: [] });
  check("applyBoard remove: a structure placed earlier the same night gets no row, and both ops are kept for History: the place is marked gone, the remove fresh; the place is by id -1, and a later place gets the next id",
    J(tonight.ops.map((o) => [o.op, o.entry, o.gone ?? null, o.fresh ?? null])) === J([["place", "S1", true, null], ["remove", "S1", null, true]]) && tonight.structures.length === 0
    && !board([effects.place("S1", t(0, 0))]).ops[0].gone
    && board([effects.place("S1", t(0, 0)), effects.place("S1", t(2, 2)), effects.remove({ structure: -1 })]).structures.map((o) => o.id).join() === "-2");
  // A rule that removes tonight's structure and then fails is rolled back whole (602.6): the earlier rule's placement is not left marked gone (Codex, #221).
  const rb = createBoard({ n: 4, players: [], creatures: [], catalog: cat, tiles: grid, nextId: 1, structures: [] });
  rb.apply([effects.place("S1", t(0, 0))]);
  let rbErr = "";
  try { rb.apply([effects.remove({ structure: -1 }), effects.grant("nobody", "S9", 1)]); } catch (x) { rbErr = x.message; }
  check("applyBoard remove: a rule that removes a structure placed tonight and then fails leaves the placement as it was (still on the board, its place op not gone, no remove op)",
    rbErr !== "" && rb.result().structures.length === 1 && J(rb.result().ops.map((o) => [o.op, o.gone ?? null])) === J([["place", null]]), J([rbErr, rb.result().ops]));
  const mk = (rule, hooks) => defineRule({ rule, ...hooks });
  const rs = (...mods) => assembleRules([one, order, ...mods]);
  const c0 = makeContext({ now: "t", settings: DEFAULT_SETTINGS, tiles: grid, catalog: cat, rng: seededRng("p") });
  const tileA = t(1, 0), tileB = t(2, 0);
  check("placement (decide, optional): no module = undefined (the engine places it); the lowest rule number that answers wins; null = not placed; a bad tile is a RuleError",
    rs().placement(c0, cat[0]) === undefined && J(rs(mk(620, { placement: () => tileB }), mk(610, { placement: () => tileA })).placement(c0, cat[0])) === J({ x: 1, y: 0, z: 0 })
    && rs(mk(610, { placement: () => undefined }), mk(620, { placement: () => null })).placement(c0, cat[0]) === null && J(rs(mk(610, { placement: () => undefined }), mk(620, { placement: () => tileB })).placement(c0, cat[0])) === J({ x: 2, y: 0, z: 0 })
    && throws(() => rs(mk(610, { placement: () => ({ x: "a" }) })).placement(c0, cat[0])) instanceof RuleError);
  check("creatureDrawing (decide, optional): undefined = its own; the lowest rule number that answers wins; a non-string answer is a RuleError",
    rs().creatureDrawing(c0, { id: 1, entry: "C2" }) === undefined && rs(mk(630, { creatureDrawing: () => "C9" }), mk(620, { creatureDrawing: () => "C8" })).creatureDrawing(c0, { id: 1, entry: "C2" }) === "C8"
    && rs(mk(620, { creatureDrawing: () => undefined }), mk(630, { creatureDrawing: () => "C9" })).creatureDrawing(c0, { id: 1, entry: "C2" }) === "C9" && throws(() => rs(mk(610, { creatureDrawing: () => 5 })).creatureDrawing(c0, { id: 1, entry: "C2" })) instanceof RuleError);
  {
    // avatarMarks (capability avatar-marks, rule 701.1): every rule's answers joined in rule order, repeats dropped, at most 3, and anything unusable reported, never thrown
    const mcat = [{ id: "I1", kind: "item", name: "Flower", attrs: {} }, { id: "I2", kind: "item", name: "Pebble", attrs: {} }, { id: "I3", kind: "item", name: "Gold", attrs: {} }, { id: "I4", kind: "item", name: "Fur", attrs: {} }, { id: "C1", kind: "creature", name: "Blob", attrs: {} }];
    const mctx = makeContext({ now: "t", settings: DEFAULT_SETTINGS, tiles: grid, catalog: mcat, rng: seededRng("p"), players: [{ ref: "a", x: 0, y: 0 }] });
    const pl = mctx.players[0];
    const ask = (...mods) => rs(...mods).avatarMarks(mctx, pl);
    const none = ask();
    const joined = ask(mk(630, { avatarMarks: () => ["I2", "I1"] }), mk(620, { avatarMarks: () => ["I1"] }));
    const capped = ask(mk(620, { avatarMarks: () => ["I1", "I2", "I3", "I4"] }));
    const silent = ask(mk(620, { avatarMarks: () => undefined }), mk(630, { avatarMarks: () => null }));
    const threw = ask(mk(620, { avatarMarks: () => { throw new Error("boom"); } }), mk(630, { avatarMarks: () => ["I1"] }));
    const notList = ask(mk(620, { avatarMarks: () => "I1" }), mk(630, { avatarMarks: () => ["I2"] }));
    const notItem = ask(mk(620, { avatarMarks: () => ["C1", "I9", "I1"] }));
    check("avatarMarks: no module = no marks and no problems; every rule's answers are joined in rule order with repeats dropped; undefined and null say nothing",
      J(none) === J({ marks: [], problems: [] }) && J(joined.marks) === J(["I1", "I2"]) && joined.problems.length === 0 && J(silent) === J({ marks: [], problems: [] }), J([none, joined, silent]));
    check("avatarMarks: at most 3 are kept, the first ones in rule order", J(capped.marks) === J(["I1", "I2", "I3"]), J(capped));
    check("avatarMarks: a rule that throws, or answers something that is not a list, is reported with its rule number and the other rules still count; a name that is not an item of the catalog is dropped alone",
      J(threw.marks) === J(["I1"]) && threw.problems.length === 1 && threw.problems[0].rule === 620 && /boom/.test(threw.problems[0].message)
      && J(notList.marks) === J(["I2"]) && notList.problems.length === 1 && notList.problems[0].rule === 620 && /list/.test(notList.problems[0].message)
      && J(notItem.marks) === J(["I1"]) && notItem.problems.length === 2 && notItem.problems.every((x) => x.rule === 620), J([threw, notList, notItem]));
    check("avatarMarks is a wired sequence hook and a module that defines it is accepted", HOOKS.avatarMarks.wired && HOOKS.avatarMarks.mode === "sequence" && rs(mk(630, { avatarMarks: () => [] })).implementers("avatarMarks").join() === "630");
  }
  const players = [{ ref: "a", x: 0, y: 0 }, { ref: "b", x: 3, y: 3 }];
  const refuseA = mk(608, { biteAllowed: (c, cr, pl) => (pl.ref === "a" ? refuse("a is safe (608)") : null) });
  const cx = (mods) => makeCtx({ players, creatures: [{ id: 1, entry: "C2", x: 1, y: 1 }], catalog: cat, modules: mods });
  const cr = { id: 1, entry: "C2", x: 1, y: 1, z: 0, hearts: 3, resting: false };
  check("biteAllowed (veto): one refusal makes ctx.mayBite false for that player only; no module means true; a creature or player may be given by id or ref; a bad answer is a RuleError",
    cx([refuseA]).mayBite(cr, "a") === false && cx([refuseA]).mayBite(1, "b") === true && cx([]).mayBite(cr, "a") === true && makeCtx({ players }).mayBite(cr, "a") === true && cx([refuseA]).mayBite(99, "a") === false
    && J(rs(refuseA).biteAllowed(c0, cr, { ref: "a" })) === J({ error: "a is safe (608)", status: 400, rule: 608 }) && rs(refuseA).biteAllowed(c0, cr, { ref: "b" }) === null
    && throws(() => cx([mk(608, { biteAllowed: () => ({ nope: 1 }) })]).mayBite(cr, "a")) instanceof RuleError);
  const cs = makeContext({ now: "t", settings: DEFAULT_SETTINGS, players: [], tiles: grid, catalog: [{ id: "S1", kind: "structure", madeBy: "W6", requester: "ana", attrs: {} }, { id: "C9", kind: "creature", attrs: {} }], structures: [{ id: 3, entry: "S1", x: 1, y: 1, w: 2, h: 2 }] });
  check("makeContext carries structures and each entry's requester (null when it has none); structureAt finds the structure holding any of its tiles, and nothing outside",
    cs.structures.length === 1 && cs.catalog[0].requester === "ana" && cs.catalog[1].requester === null && makeContext({ now: "t", settings: {} }).structures.length === 0
    && [[1, 1], [2, 1], [1, 2], [2, 2]].every(([x, y]) => api.structureAt(cs, x, y)?.id === 3) && api.structureAt(cs, 3, 1) === undefined && api.structureAt(cs, 0, 1) === undefined && api.structureAt(cs, 1, 1, 1) === undefined && api.structureAt({}, 1, 1) === undefined);
  const place = (entries, ask, o = {}) => placement.choosePlacements({ entries, ask, nextId: 1, ctx: makeContext({ now: "t", settings: DEFAULT_SETTINGS, tiles: o.tiles ?? grid, players: o.players ?? [], creatures: [], structures: [], catalog: cat, rng: seededRng("q") }) });
  const house = { id: "S1", kind: "structure", attrs: { size: { w: 2, h: 2 } } }, house2 = { ...house, id: "S3" }, cat1 = { id: "C2", kind: "creature", attrs: { hearts: 3 } };
  const big = makeTiles([0, 1, 2, 3, 4, 5].flatMap((x) => [0, 1, 2, 3, 4, 5].map((y) => ({ x, y, z: 0 }))));
  const r1 = place([house, house2, cat1], () => undefined, { tiles: big });
  check("choosePlacements: with no rule's say every entry gets its own place (a structure's whole footprint free of the others, a creature on a free tile), and the ids go on from nextId",
    r1.effects.length === 3 && r1.noRoom.length === 0 && r1.creatures[0].id === 1 && (() => { const b = applyBoard({ n: 4, effects: r1.effects, players: [], creatures: [], catalog: [...cat, { ...cat[0], id: "S3" }], tiles: big, nextId: 1 }); return b.structures.length === 2 && b.creatures.length === 1; })());
  const same = place([house, house2], () => t(0, 0));
  check("choosePlacements: two entries a rule sends to the same tile: the second is not placed (a History line), the night does not fail", same.effects.length === 1 && same.noRoom.join() === "S3");
  check("choosePlacements: a tile a rule names that is uncharted, partly off the chart, or under a piece is not placed; null is not placed and says nothing; no room anywhere = noRoom; a structure with no size = noRoom",
    place([house], () => t(9, 9)).noRoom.length === 1 && place([house], () => t(3, 3)).noRoom.length === 1 && place([cat1], () => t(0, 0), { players: [P("a", 0, 0)] }).noRoom.length === 1
    && place([house], () => null).noRoom.length === 0 && place([house], () => null).effects.length === 0 && place([house], () => undefined, { tiles: makeTiles([t(0, 0)]) }).noRoom.length === 1 && place([{ id: "S2", kind: "structure", attrs: {} }], () => undefined).noRoom.length === 1);
  check("placement, creatureDrawing and biteAllowed are wired, and a module that defines them is accepted", HOOKS.placement.wired && HOOKS.creatureDrawing.wired && HOOKS.biteAllowed.wired && HOOKS.biteAllowed.mode === "veto" && throws(() => defineRule({ rule: 640, placement: () => null, creatureDrawing: () => undefined, biteAllowed: () => null })) === null);
}

{
  console.log("departures: the tiles pieces left today are a ctx fact a rule can read (rule 504.2)");
  const here = [{ x: 1, y: 2, player: "a" }];
  const sameTile = (to) => (t) => t.x === to.x && t.y === to.y && t.z === (to.z ?? 0);
  const stink = m(510, { actionAllowed: (c, _a, act) => act.kind === "move" && c.leftToday.some(sameTile(act.to)) ? refuse("Stinks (510.1).", 409) : null });
  const mv = (rules, c, to) => assembleRules([one, order, ...rules]).actionAllowed(c, { ref: "b" }, { kind: "move", to });
  const left = makeCtx({ leftToday: here, players: [{ ref: "b", x: 0, y: 0 }] }), none = makeCtx({ players: [{ ref: "b", x: 0, y: 0 }] });
  check("makeContext carries leftToday as {x, y, z, player} (z defaults to 0), deep-frozen, in the order given; it is [] when nothing is given",
    J(left.leftToday) === J([{ x: 1, y: 2, z: 0, player: "a" }]) && Object.isFrozen(left.leftToday) && Object.isFrozen(left.leftToday[0]) && J(none.leftToday) === "[]" && J(makeContext({ now: "t", settings: DEFAULT_SETTINGS }).leftToday) === "[]");
  check("a rule that reads ctx.leftToday refuses a move onto a tile left today (a 409 naming the rule) and allows a move onto any other tile",
    J(mv([stink], left, { x: 1, y: 2, z: 0 })) === J({ error: "Stinks (510.1).", status: 409, rule: 510 }) && mv([stink], left, { x: 1, y: 3, z: 0 }) === null && mv([stink], left, { x: 1, y: 2, z: 1 }) === null);
  check("negative control: the same ctx with no module about it allows the move onto the left tile (recording changes nothing until a rule uses it)",
    mv([m(511, {})], left, { x: 1, y: 2, z: 0 }) === null && mv([], left, { x: 1, y: 2, z: 0 }) === null);
  check("negative control: the rule allows the same move when nothing was left today", mv([stink], none, { x: 1, y: 2, z: 0 }) === null);
}

{
  console.log("notes: the postNote hook (rule 805.1; capability notes)");
  const world = () => makeContext({ now: "t", settings: DEFAULT_SETTINGS, players: [{ ref: "a", x: 0, y: 0 }] });
  const postBy = (mods, post = { kind: "note" }) => assembleRules([one, order, ...mods]).postNote(world(), A, post);
  check("postNote: no module → 'The game's rules have no notes.' (409, rule 0); null allows with its rule; undefined from every module → NO_RULE_POSTS", (() => {
    const none = postBy([]), yes = postBy([m(805, { postNote: () => null })]), silent = postBy([m(805, { postNote: () => undefined })]);
    return none.status === 409 && none.rule === 0 && /no notes/.test(none.error) && yes.ok === true && yes.rule === 805 && silent.error === NO_RULE_POSTS && silent.rule === 0 && silent.status === 409;
  })());
  check("postNote: the first refusal in rule order wins over an earlier allow; a bad answer is a RuleError naming the rule", (() => {
    const wins = postBy([m(805, { postNote: () => null }), m(806, { postNote: () => refuse("not today", 409) }), m(807, { postNote: () => refuse("later", 403) })]);
    const bad = throws(() => postBy([m(805, { postNote: () => ({ status: 409 }) })])), bad2 = throws(() => postBy([m(805, { postNote: () => true })]));
    return wins.error === "not today" && wins.rule === 806 && wins.status === 409 && bad instanceof RuleError && bad.rule === 805 && bad2 instanceof RuleError;
  })());
  check("postNote passes the poster and the post ({kind, note, to}) to the rule, never a text; the engine asks nothing else", (() => {
    let got = null;
    const r = postBy([m(805, { postNote: (c, p, post) => { got = [p.ref, post]; return null; } })], { kind: "comment", note: 4, to: "gremlin" });
    return J(got) === '["a",{"kind":"comment","note":4,"to":"gremlin"}]' && r.ok === true;
  })());
  check("a game with a postNote module is a game with notes (hasNotes is the implementers list); postNote is a wired veto hook", assembleRules([one, order, m(805, { postNote: () => null })]).implementers("postNote").length === 1 && assembleRules([one, order]).implementers("postNote").length === 0 && HOOKS.postNote.mode === "veto" && HOOKS.postNote.wired === true);
}

{
  console.log("creature-strike: a player strikes a creature; default deny; hurt after a strike (rules 601.2, 601.3, 603.2)");
  const cat = [{ id: "C1", kind: "creature", name: "Blob", attrs: { temper: "hostile", hearts: 3 } }];
  const world = () => makeContext({ now: "t", settings: DEFAULT_SETTINGS, catalog: cat, tiles: makeTiles([]), rng: seededRng("k"),
    players: [{ ref: "a", x: 0, y: 0 }], creatures: [{ id: 1, entry: "C1", x: 1, y: 0, hearts: 3 }, { id: 2, entry: "C1", x: 5, y: 5, hearts: 1 }] });
  const strikeBy = (mods, c = world(), id = 1) => assembleRules([one, order, ...mods]).strikeCreature(c, A, id);
  check("strikeCreature: no module at all is a refusal 'The game's rules have no striking.' (409, rule 0): default deny", (() => {
    const r = strikeBy([]);
    return r.ok === undefined && r.error === "The game's rules have no striking." && r.status === 409 && r.rule === 0 && assembleRules([one, order]).implementers("strikeCreature").length === 0;
  })());
  check("strikeCreature: a module that only says undefined is a refusal too ('No rule lets you strike that.'); null allows and names the rule", (() => {
    const silent = strikeBy([m(618, { strikeCreature: () => undefined })]), yes = strikeBy([m(618, { strikeCreature: () => null })]);
    return silent.error === "No rule lets you strike that." && silent.status === 409 && silent.rule === 0 && yes.ok === true && yes.rule === 618;
  })());
  check("strikeCreature: a refusal wins over an earlier allow and keeps its rule and status; a creature not on the board is refused; a bad answer is a RuleError naming the rule", (() => {
    const wins = strikeBy([m(618, { strikeCreature: () => null }), m(619, { strikeCreature: () => refuse("not today", 409) })]);
    const gone = strikeBy([m(618, { strikeCreature: () => null })], world(), 99);
    const bad = throws(() => strikeBy([m(618, { strikeCreature: () => ({ status: 409 }) })])), bad2 = throws(() => strikeBy([m(618, { strikeCreature: () => true })]));
    return wins.error === "not today" && wins.status === 409 && wins.rule === 619 && gone.error === "That creature isn't on the board." && gone.rule === 618
      && bad instanceof RuleError && bad.rule === 618 && bad2 instanceof RuleError;
  })());
  check("strikeCreature passes the striker and the creature's id to the rule (nothing else: the engine asks nothing about adjacency, temper or hearts)", (() => {
    let got = null;
    const r = strikeBy([m(618, { strikeCreature: (c, s, id) => { got = [s.ref, id, c.creatures.length]; return null; } })], world(), 2);
    return J(got) === '["a",2,2]' && r.ok === true;
  })());
  check("a game with a strikeCreature module is a game with striking (hasStrike is the implementers list); strike is an action kind and strikeCreature a wired veto hook", assembleRules([one, order, m(618, { strikeCreature: () => null })]).implementers("strikeCreature").length === 1
    && ACTION_KINDS.includes("strike") && HOOKS.strikeCreature.mode === "veto" && HOOKS.strikeCreature.wired === true);
  check("afterAction gets {kind: 'strike', creature} and may return hurt for the struck creature; hurt is on the applied list and still not a night effect", (() => {
    const after = assembleRules([one, order, m(618, { afterAction: (c, a, act) => (act.kind === "strike" ? [effects.hurt(act.creature, 1)] : []) })]).afterAction(world(), A, { kind: "strike", creature: 1 });
    return J(after) === J([effects.hurt(1, 1)]) && APPLIED_EFFECTS.includes("hurt") && !NIGHT_EFFECTS.includes("hurt");
  })());
}

{
  console.log("item-use: a player uses up an item; a rule takes an item at night; every player's ctx carries the day each unit was acquired (rule 704.1; W21)");
  const cat = [{ id: "I1", kind: "item", name: "Flower", madeBy: "W4", attrs: {} }, { id: "I3", kind: "item", name: "Snowy Fur", madeBy: "W21", attrs: {} }];
  const world = (items = { I3: 1 }, acquired = { I3: [2] }) => makeContext({ now: "t", settings: DEFAULT_SETTINGS, catalog: cat, tiles: makeTiles([]), rng: seededRng("k"), day: 5, players: [{ ref: "a", x: 0, y: 0, items, acquired }, { ref: "b", x: 1, y: 1 }] });
  const useBy = (mods, c = world(), entry = "I3") => assembleRules([one, order, ...mods]).useItem(c, A, entry);
  check("useItem: no module at all is a refusal \"The game's rules have no using of items.\" (409, rule 0): default deny", (() => {
    const r = useBy([]);
    return r.ok === undefined && r.error === "The game's rules have no using of items." && r.status === 409 && r.rule === 0 && assembleRules([one, order]).implementers("useItem").length === 0;
  })());
  check("useItem: a module that only says undefined is a refusal too ('No rule lets you use that.'); null allows and names the rule", (() => {
    const silent = useBy([m(622, { useItem: () => undefined })]), yes = useBy([m(622, { useItem: () => null })]);
    return silent.error === "No rule lets you use that." && silent.status === 409 && silent.rule === 0 && yes.ok === true && yes.rule === 622;
  })());
  check("useItem: a refusal wins over an earlier allow and keeps its rule and status; a user who holds none gets 'You have no Snowy Fur.' (the engine's one addition); a bad answer is a RuleError naming the rule", (() => {
    const wins = useBy([m(622, { useItem: () => null }), m(623, { useItem: () => refuse("not today", 409) })]);
    const none = useBy([m(622, { useItem: () => null })], world({}, {}));
    const bad = throws(() => useBy([m(622, { useItem: () => ({ status: 409 }) })])), bad2 = throws(() => useBy([m(622, { useItem: () => true })]));
    return wins.error === "not today" && wins.rule === 623 && wins.status === 409 && none.error === "You have no Snowy Fur." && none.status === 409 && none.rule === 622 && bad instanceof RuleError && bad.rule === 622 && bad2 instanceof RuleError;
  })());
  check("useItem passes the user and the item's id to the rule, and the rule can read when each unit was acquired", (() => {
    let got = null;
    useBy([m(622, { useItem: (c, u, e) => { got = [u.ref, e, c.players[0].acquired.I3[0], c.day]; return null; } })]);
    return J(got) === J(["a", "I3", 2, 5]);
  })());
  check("a game with a useItem module is a game with using of items (the implementers list); use_item is an action kind and useItem a wired veto hook; an action kind of the turn guard", assembleRules([one, order, m(622, { useItem: () => null })]).implementers("useItem").length === 1
    && ACTION_KINDS.includes("use_item") && HOOKS.useItem.mode === "veto" && HOOKS.useItem.wired === true);
  check("afterAction gets {kind: 'use_item', entry} and may return a grant (the rule's own random count from ctx.rng); grant is already an applied effect", (() => {
    const mod = m(622, { afterAction: (c, a, act) => (act.kind === "use_item" ? [effects.grant(a.ref, "I1", 1 + Math.floor(c.rng() * 5))] : []) });
    const after = assembleRules([one, order, mod]).afterAction(world(), A, { kind: "use_item", entry: "I3" });
    return after.length === 1 && after[0].type === "grant" && after[0].count >= 1 && after[0].count <= 5 && validateEffect(after[0]) === null && APPLIED_EFFECTS.includes("grant");
  })());
  check("take: effects.take(player, entry, count) validates 1 to 20 whole counts (default 1) for a player and an entry, refuses the rest; it is a night effect and NOT an applied afterAction effect", (() => {
    const ok = [effects.take("a", "I3"), effects.take("a", "I3", 1), effects.take("a", "I3", 20)].map(validateEffect);
    const bad = [effects.take("a", "I3", 0), effects.take("a", "I3", 21), effects.take("a", "I3", 1.5), effects.take("", "I3"), effects.take("a", ""), { type: "take", player: "a", entry: "I3" }].map(validateEffect);
    return ok.every((x) => x === null) && bad.every((x) => typeof x === "string") && J(effects.take("a", "I3")) === J({ type: "take", player: "a", entry: "I3", count: 1 }) && NIGHT_EFFECTS.includes("take") && EFFECT_TYPES.includes("take") && !APPLIED_EFFECTS.includes("take");
  })());
  check("take: a night rule may return it; a take from afterAction validates (it is the host that refuses it, as any effect not applied there)", (() => {
    const night = assembleRules([one, order, m(622, { night: (c) => [effects.take("a", "I3", 1)] })]).night(world(), { applied: [] });
    const nope = throws(() => assembleRules([one, order, m(622, { onEnacted: () => [effects.take("a", "I3", 1)] })]).onEnacted(world(), { number: 1 }));
    return J(night) === J([{ ...effects.take("a", "I3", 1), rule: 622 }]) && nope instanceof RuleError && /take effect can't be returned by onEnacted/.test(nope.message);
  })());
  check("ctx.players[i].acquired: {entry: [day, ...]} per player, a copy ({} when none), frozen, and the same length as items for a consistent holder; the board-less ctx has {}", (() => {
    const c = world({ I3: 2 }, { I3: [1, 4] });
    const lonely = makeContext({ now: "t", settings: DEFAULT_SETTINGS, players: [{ ref: "z", x: 0, y: 0 }] });
    return J(c.players[0].acquired) === J({ I3: [1, 4] }) && c.players[0].acquired.I3.length === c.players[0].items.I3 && J(c.players[1].acquired) === "{}" && Object.isFrozen(c.players[0].acquired) && Object.isFrozen(c.players[0].acquired.I3) && J(lonely.players[0].acquired) === "{}";
  })());
  const play = (acquired, items) => ({ ref: "a", x: 0, y: 0, z: 0, hearts: 3, state: "living", deadDay: null, items, acquired });
  const fresh = (players = [play({ I3: [1, 2, 2, 4] }, { I3: 4 }), { ref: "b", x: 1, y: 1, z: 0, hearts: 3, state: "living", items: {}, acquired: {} }]) => createBoard({ n: 6, players, creatures: [], catalog: cat, tiles: makeTiles([]), nextId: 1 });
  check("createBoard take: removes the OLDEST units first (the acquired days stay in step with the holdings), writes one op with the count it really took, and the next rule's snapshot shows it", (() => {
    const b = fresh(); b.apply([effects.take("a", "I3", 2)]);
    const r = b.result(), snap = b.snapshot().players[0];
    return J(r.ops) === J([{ op: "take", player: "a", entry: "I3", count: 2, rule: null }]) && r.players[0].items.I3 === 2 && J(r.players[0].acquired.I3) === J([2, 4]) && J(snap.acquired) === J({ I3: [2, 4] }) && snap.items.I3 === 2;
  })());
  check("createBoard take: never below what the player holds (asked for 5, held 4: all 4 go, the op says 4); taking the last unit leaves no entry; taking what they don't hold writes NO op and changes nothing", (() => {
    const b = fresh(); b.apply([effects.take("a", "I3", 5)]);
    const none = fresh(); none.apply([effects.take("b", "I3", 3), effects.take("a", "I1", 2)]);
    return J(b.result().ops) === J([{ op: "take", player: "a", entry: "I3", count: 4, rule: null }]) && J(b.result().players[0].items) === "{}" && J(b.result().players[0].acquired) === "{}" && none.result().ops.length === 0 && none.result().players[0].items.I3 === 4;
  })());
  check("createBoard take: an unknown player, or an entry that is not an item of the catalog, throws (refused, never dropped: the night skips that rule); a list that fails halfway is undone, acquired included", (() => {
    const b = fresh();
    const e1 = throws(() => b.apply([effects.take("zz", "I3", 1)])), e2 = throws(() => b.apply([effects.take("a", "C9", 1)]));
    const e3 = throws(() => b.apply([effects.take("a", "I3", 1), effects.take("zz", "I3", 1)]));
    return e1 && /no player zz/.test(e1.message) && e2 && /not an item entry/.test(e2.message) && e3 && J(b.result().players[0].acquired.I3) === J([1, 2, 2, 4]) && b.result().players[0].items.I3 === 4 && b.result().ops.length === 0;
  })());
  check("createBoard grant and moveItem keep acquired in step: a night grant adds units acquired tonight (day n) at the end, a pass takes the giver's oldest unit and gives the receiver one acquired tonight", (() => {
    const b = fresh(); b.apply([effects.grant("a", "I3", 2), effects.moveItem("I3", "a", "b")]);
    const [a, bb] = b.result().players;
    return J(a.acquired.I3) === J([2, 2, 4, 6, 6]) && a.items.I3 === 5 && J(bb.acquired.I3) === J([6]) && bb.items.I3 === 1;
  })());
  check("the build's effects check (checkModuleEffects) runs afterAction for using each item: a take returned there, or a take with a count of 0 at night, is reported with the rule number; a grant after a use is fine", (() => {
    const catalog = [{ id: "I1", kind: "item", name: "Flower", attrs: {} }, { id: "I3", kind: "item", name: "Snowy Fur", attrs: {} }];
    const takesAfter = m(622, { afterAction: (c, a, act) => (act.kind === "use_item" ? [effects.take(a.ref, "I3", 1)] : []) });
    const zero = m(623, { night: () => [{ type: "take", player: "p1", entry: "I3", count: 0 }] });
    const fine = m(624, { afterAction: (c, a, act) => (act.kind === "use_item" ? [effects.grant(a.ref, "I1", 2)] : []), night: (c) => [effects.take("p1", "I3", 1)] });
    const r = checkModuleEffects([takesAfter, zero, fine], { catalog });
    return r.problems.some((p) => /rule 622 afterAction: the take effect can't be returned by afterAction/.test(p)) && r.problems.some((p) => /rule 623 night: take needs/.test(p)) && !r.problems.some((p) => /rule 624/.test(p));
  })());
  check("createBoard with players that carry no acquired (a test, an older state) still works: a take just removes the count", (() => {
    const b = createBoard({ n: 6, players: [{ ref: "a", x: 0, y: 0, z: 0, hearts: 3, state: "living", items: { I3: 2 } }], creatures: [], catalog: cat, tiles: makeTiles([]), nextId: 1 });
    b.apply([effects.take("a", "I3", 1)]);
    return b.result().players[0].items.I3 === 1 && b.result().ops.length === 1;
  })());
}

{
  console.log("player-strike: a player strikes another player; default deny; hurtPlayer after a strike; ctx.today.strikes (rules 601.2, 603.1)");
  const world = (o = {}) => makeContext({ now: "t", settings: DEFAULT_SETTINGS, catalog: [], tiles: makeTiles([]), rng: seededRng("k"), today: o.today,
    players: [{ ref: "a", x: 0, y: 0 }, { ref: "b", x: 1, y: 0 }, { ref: "c", x: 5, y: 5, state: "dead", hearts: 0, deadDay: 1 }] });
  const hitBy = (mods, c = world(), target = "b", who = A) => assembleRules([one, order, ...mods]).strikePlayer(c, who, target);
  check("strikePlayer: no module at all is a refusal 'The game's rules have no striking of players.' (409, rule 0): default deny", (() => {
    const r = hitBy([]);
    return r.ok === undefined && r.error === "The game's rules have no striking of players." && r.status === 409 && r.rule === 0 && assembleRules([one, order]).implementers("strikePlayer").length === 0;
  })());
  check("strikePlayer: a module that only says undefined is a refusal too ('No rule lets you strike that player.'); null allows and names the rule", (() => {
    const silent = hitBy([m(709, { strikePlayer: () => undefined })]), yes = hitBy([m(709, { strikePlayer: () => null })]);
    return silent.error === "No rule lets you strike that player." && silent.status === 409 && silent.rule === 0 && yes.ok === true && yes.rule === 709;
  })());
  check("strikePlayer: a refusal wins over an earlier allow and keeps its rule and status; a bad answer is a RuleError naming the rule", (() => {
    const wins = hitBy([m(709, { strikePlayer: () => null }), m(710, { strikePlayer: () => refuse("not today", 409) })]);
    const bad = throws(() => hitBy([m(709, { strikePlayer: () => ({ status: 409 }) })])), bad2 = throws(() => hitBy([m(709, { strikePlayer: () => true })]));
    return wins.error === "not today" && wins.rule === 710 && wins.status === 409 && bad instanceof RuleError && bad.rule === 709 && bad2 instanceof RuleError;
  })());
  check("strikePlayer: the engine adds only that the target is another player of the game: yourself and a stranger are refused (409), a dead player is the rule's to ask", (() => {
    const allow = [m(709, { strikePlayer: () => null })];
    return hitBy(allow, world(), "a").error === "You can't strike yourself." && hitBy(allow, world(), "zz").error === "That player isn't in the game." && hitBy(allow, world(), "c").ok === true;
  })());
  check("strikePlayer passes the striker and the target's ref to the rule, and a rule can read ctx.today.strikes (a strike of a creature carries its entry; other fields are dropped; deep-frozen)", (() => {
    let got = null;
    const t = { strikes: [{ striker: "a", to: { player: "c" } }, { striker: "c", to: { creature: 4, entry: "C1", extra: 1 } }] };
    const r = hitBy([m(709, { strikePlayer: (c, s, target) => { got = [s.ref, target, c.today.strikes.length]; return c.today.strikes.some((x) => x.striker === s.ref) ? refuse("once a day", 409) : null; } })], world({ today: t }));
    return J(got) === '["a","b",2]' && r.error === "once a day" && J(world({ today: t }).today.strikes) === J([{ striker: "a", to: { player: "c" } }, { striker: "c", to: { creature: 4, entry: "C1" } }]) && Object.isFrozen(world({ today: t }).today.strikes[0].to);
  })());
  check("a game with a strikePlayer module is a game with striking of players (the implementers list); strike_player is an action kind and strikePlayer a wired veto hook", assembleRules([one, order, m(709, { strikePlayer: () => null })]).implementers("strikePlayer").length === 1
    && ACTION_KINDS.includes("strike_player") && HOOKS.strikePlayer.mode === "veto" && HOOKS.strikePlayer.wired === true);
  check("afterAction gets {kind: 'strike_player', target} and may return hurtPlayer for the struck player; hurtPlayer is on the applied list and not a night effect; 1 to 20 hearts and a player are required", (() => {
    const after = assembleRules([one, order, m(709, { afterAction: (c, a, act) => (act.kind === "strike_player" ? [effects.hurtPlayer(act.target, 1)] : []) })]).afterAction(world(), A, { kind: "strike_player", target: "b" });
    const bad = (e) => testingValidateEffect(e) !== null;
    return J(after) === '[{"type":"hurtPlayer","player":"b","hearts":1}]' && APPLIED_EFFECTS.includes("hurtPlayer") && !NIGHT_EFFECTS.includes("hurtPlayer")
      && bad({ type: "hurtPlayer", player: "b", hearts: 0 }) && bad({ type: "hurtPlayer", player: "b", hearts: 21 }) && bad({ type: "hurtPlayer", player: "", hearts: 1 }) && bad({ type: "hurtPlayer", hearts: 1 }) && !bad({ type: "hurtPlayer", player: "b", hearts: 20 });
  })());
  check("a night hook can't return hurtPlayer (it is for an action's own guarded batch only)", (() => {
    const e = throws(() => assembleRules([one, order, m(709, { night: () => [effects.hurtPlayer("b", 1)] })]).night(world(), { applied: [] }));
    return e instanceof RuleError && /can't be used at night/.test(e.message);
  })());
}

{
  console.log("creature-items: creatures hold items, a player can give one, a rule's afterAction can eat and hurt (rules 704.1, 601.3, 603.2)");
  const cat = [{ id: "I1", kind: "item", name: "Flower", madeBy: "W4", attrs: {} }, { id: "C1", kind: "creature", name: "Blob", attrs: { temper: "hostile", hearts: 3 } }];
  const world = (n = 1, creatureItems = {}) => makeContext({ now: "t", settings: DEFAULT_SETTINGS, catalog: cat, tiles: makeTiles([]), rng: seededRng("k"),
    players: [{ ref: "a", x: 0, y: 0, items: n ? { I1: n } : {} }], creatures: [{ id: 1, entry: "C1", x: 1, y: 0, hearts: 3, items: creatureItems }, { id: 2, entry: "C1", x: 5, y: 5, hearts: null }] });
  const giveTo = (mods, c = world(), id = 1) => assembleRules([one, order, ...mods]).giveCreature(c, A, id, "I1");
  const c1 = world(1, { I1: 1 });
  check("ctx.creatures[i].items is {entryId: count}, deep-frozen; a creature given no items has {}", J(c1.creatures[0].items) === '{"I1":1}' && J(c1.creatures[1].items) === "{}" && Object.isFrozen(c1.creatures[0].items));
  check("giveCreature: no module → 'The game's rules have no giving to creatures.' (409, rule 0); null allows with its rule; undefined from every module → NO_RULE_GIVES", (() => {
    const none = giveTo([]), yes = giveTo([m(707, { giveCreature: () => null })]), silent = giveTo([m(707, { giveCreature: () => undefined })]);
    return none.status === 409 && none.rule === 0 && /no giving to creatures/.test(none.error) && yes.ok === true && yes.rule === 707 && silent.error === NO_RULE_GIVES && silent.rule === 0;
  })());
  check("giveCreature: a refusal wins over an earlier allow; a creature not on the board is refused; a giver holding none gets 'You have no Flower.'; a bad answer is a RuleError naming the rule", (() => {
    const wins = giveTo([m(707, { giveCreature: () => null }), m(708, { giveCreature: () => refuse("not today", 409) })]);
    const gone = giveTo([m(707, { giveCreature: () => null })], world(), 99), empty = giveTo([m(707, { giveCreature: () => null })], world(0));
    const bad = throws(() => giveTo([m(707, { giveCreature: () => ({ status: 409 }) })])), bad2 = throws(() => giveTo([m(707, { giveCreature: () => true })]));
    return wins.error === "not today" && wins.rule === 708 && gone.status === 409 && gone.error === "That creature isn't on the board." && empty.status === 409 && empty.error === "You have no Flower." && empty.rule === 707
      && bad instanceof RuleError && bad.rule === 707 && bad2 instanceof RuleError;
  })());
  check("giveCreature passes the creature's id and the item to the rule; the engine itself asks nothing about adjacency or temper", (() => {
    let got = null;
    const r = giveTo([m(707, { giveCreature: (c, g, id, e) => { got = [g.ref, id, e]; return null; } })], world(1), 2);
    return J(got) === '["a",2,"I1"]' && r.ok === true;   // creature 2 is five tiles away and has no hearts: still allowed, that is the rule's to say
  })());
  check("negative control: a game whose only giveItem module refuses non-player targets (706's shape) still gives player to player as before, and giveCreature is untouched by it", (() => {
    const mod706 = m(706, { giveItem: (c, g, t, e) => (c.players.find((p) => p.ref === t) ? null : refuse("Say who to give it to.", 400)) });
    const c = makeContext({ now: "t", settings: DEFAULT_SETTINGS, catalog: cat, tiles: makeTiles([]), rng: seededRng("k"), players: [{ ref: "a", x: 0, y: 0, items: { I1: 1 } }, { ref: "t", x: 1, y: 1 }], creatures: [{ id: 1, entry: "C1", x: 1, y: 0, hearts: 3 }] });
    const rules = assembleRules([one, order, mod706]);
    const toPlayer = rules.giveItem(c, A, "t", "I1"), toCreature = rules.giveCreature(c, A, 1, "I1");
    return toPlayer.ok === true && toPlayer.rule === 706 && toCreature.status === 409 && /no giving to creatures/.test(toCreature.error)
      && assembleRules([one, order, mod706, m(707, { giveCreature: () => null })]).giveItem(c, A, "t", "I1").ok === true;
  })());
  check("eat and hurt: good and bad shapes; both are afterAction effects (APPLIED_EFFECTS) and neither is a night effect", validateEffect(effects.eat(1, "I1")) === null && validateEffect(effects.hurt(1, 1)) === null && validateEffect(effects.hurt(1, 99)) === null
    && validateEffect({ type: "eat", creature: 1 }) !== null && validateEffect({ type: "eat", creature: "1", entry: "I1" }) !== null && validateEffect({ type: "eat", creature: 1, entry: "" }) !== null
    && validateEffect({ type: "hurt", creature: 1, hearts: 0 }) !== null && validateEffect({ type: "hurt", creature: 1, hearts: 100 }) !== null && validateEffect({ type: "hurt", creature: 1, hearts: 1.5 }) !== null && validateEffect({ type: "hurt", hearts: 1 }) !== null
    && APPLIED_EFFECTS.includes("eat") && APPLIED_EFFECTS.includes("hurt") && !NIGHT_EFFECTS.includes("eat") && !NIGHT_EFFECTS.includes("hurt") && APPLIED_EFFECTS.includes("grant") && APPLIED_EFFECTS.includes("chart"));
  check("hurt is returned after a move as after a strike or a give (any action kind); the engine's list of applied effects has it, and it is still no night effect", (() => {
    const after = assembleRules([one, order, m(707, { afterAction: (c, a, act) => (act.kind === "move" ? [effects.hurt(1, 1)] : []) })]).afterAction(world(), A, { kind: "move", to: { x: 1, y: 1, z: 0 } });
    return J(after) === J([effects.hurt(1, 1)]) && APPLIED_EFFECTS.includes("hurt") && !NIGHT_EFFECTS.includes("hurt");
  })());
  check("a night rule that returns hurt (or eat) is refused: 'can't be used at night'; afterAction may return them", (() => {
    const night = throws(() => assembleRules([one, order, m(707, { night: () => [effects.hurt(1, 1)] })]).night(world(), { applied: [] }));
    const nightEat = throws(() => assembleRules([one, order, m(707, { night: () => [effects.eat(1, "I1")] })]).night(world(), { applied: [] }));
    const after = assembleRules([one, order, m(707, { afterAction: (c, a, act) => (act.kind === "give_creature" ? [effects.eat(act.creature, act.entry), effects.hurt(act.creature, 1)] : []) })]).afterAction(world(), A, { kind: "give_creature", creature: 1, entry: "I1" });
    return night instanceof RuleError && /can't be used at night/.test(night.message) && nightEat instanceof RuleError && /can't be used at night/.test(nightEat.message) && J(after) === J([effects.eat(1, "I1"), effects.hurt(1, 1)]);
  })());
  check("an afterAction rule with no give_creature in it sees nothing new: a move still gets only its own effects", J(assembleRules([one, order, m(504, { afterAction: (c, a, act) => (act.kind === "move" ? [effects.chart([{ x: 0, y: 0 }])] : []) })]).afterAction(world(), A, { kind: "give_creature", creature: 1, entry: "I1" })) === "[]");
}

console.log("effects fail at build, not at night (rule 107.4)");
{
  // The fixture game's rule 505 with extra hooks, so a module returning a malformed effect goes through the real bundler check (a child with the game's modules).
  const withHooks = (hooks) => (d) => put(d, "rules/505.ts", readFileSync(pjoin(FIX, "rules/505.ts"), "utf8").replace("import { SHARED_TILES, chartOffsets, defineRule }", "import { SHARED_TILES, chartOffsets, defineRule, effects }").replace("  rule: 505,\n", `  rule: 505,\n${hooks}\n`));
  const verdict = (hooks) => { try { return { ok: true, c: quiet(() => checkTree(pjoin(tree("fx", withHooks(hooks)), "fx"), "fx", { skipTests: true })) }; } catch (e) { return { ok: false, msg: String(e.message) }; } };
  const BAD_ARGS = `  /** @rule 505 */\n  onJoin(ctx, joiner) { return [(effects.grant as any)(joiner.ref, "I1", { once: "w11-pinecone-1" })]; },`;   // rule 512's shape: the options in the count slot
  const BAD_ONCE = `  /** @rule 505 */\n  night(ctx) { return ctx.players.map((p) => effects.grant(p.ref, "I1", 1, { once: "W11-pinecone-1" })); },`;   // an upper case once key
  const GOOD = `  /** @rule 505 */\n  onJoin(ctx, joiner) {\n    return [effects.grant(joiner.ref, "I1", 1, { once: "w11-pinecone-1" })];\n  },\n  /** @rule 505 */\n  night(ctx) {\n    return ctx.players.map((p) => effects.grant(p.ref, "I1", 2));\n  },`;
  const a = verdict(BAD_ARGS), b = verdict(BAD_ONCE), g = verdict(GOOD);
  check("the check rejects a grant with the options in the count slot (rule 512's shape on 11-30), naming the rule, the hook and the validator's message", !a.ok && /rule 505 onJoin: grant needs a player, an item entry and a whole count from 1 to 99/.test(a.msg) && /"count":\{"once":"w11-pinecone-1"\}/.test(a.msg), a.msg);
  check("...and a grant whose once key has an upper case letter, in a night hook", !b.ok && /rule 505 night: grant's once must be a short id of lower case letters, digits and dashes/.test(b.msg) && /"once":"W11-pinecone-1"/.test(b.msg), b.msg);
  check("...and passes a well formed grant, counting the hook calls it made", g.ok && g.c.effects.calls > 0 && g.c.effects.skipped.length === 0, J(g.c?.effects) ?? g.msg);
  check("an effect the hook does not take (onJoin gives items only) is rejected the same way the engine would at join", (() => { const r = verdict(`  /** @rule 505 */\n  onJoin(ctx, joiner) { return [effects.points(joiner.ref, 1, "x")]; },`); return !r.ok && /rule 505 onJoin: the points effect can't be returned by onJoin \(it takes: grant\)/.test(r.msg); })());
  check("a night rule returning something that is not a list, and an ending returning a bad effect, are rejected", (() => {
    const r1 = verdict(`  /** @rule 505 */\n  night() { return { type: "grant" }; },`), r2 = verdict(`  /** @rule 505 */\n  ending() { return { type: "game_over", ending: "win", player: null, reason: "r" }; },`);
    return !r1.ok && /rule 505 night: a hook that returns effects must return a list/.test(r1.msg) && !r2.ok && /rule 505 ending: game_over needs an ending/.test(r2.msg);
  })());
  check("a hook that throws on the fixture board (it needs real game state) does not fail the build by itself; it is listed as skipped", (() => {
    const r = verdict(`  /** @rule 505 */\n  night(ctx) {\n    return [effects.points(ctx.players[7].ref, 1, "needs eight players")];\n  },`);
    return r.ok && r.c.effects.skipped.some((x) => /rule 505 night on .*threw/.test(x));
  })());
  // The check runs on the game's own catalog: a rule that finds its entry in ctx.catalog returns nothing until it is there (703.4), so a board without it would look at nothing.
  const findsItem = { rule: 512, night: (ctx) => (ctx.catalog.some((e) => e.kind === "item" && e.name === "Pinecone") ? ctx.players.map((p) => ({ type: "grant", player: p.ref, entry: "I1", count: { once: "x" } })) : []) };
  const noCat = checkModuleEffects([findsItem]), withCat = checkModuleEffects([findsItem], { catalog: [{ id: "I1", kind: "item", name: "Pinecone", attrs: {} }] });
  check("the fixture boards hold the game's catalog: a rule that acts only on an entry of it is exercised once the catalog has the entry", noCat.problems.length === 0 && withCat.problems.length === 1 && /^rule 512 night: grant needs/.test(withCat.problems[0]), J(withCat.problems));
  check("the same problem on both fixture boards is reported once, and a hook reports at most 3 distinct problems", (() => {
    const many = { rule: 513, night: (ctx, info) => [{ type: "grant", player: "p" + ctx.day + info.applied.length, entry: "I1", count: 0 }] };   // a different bad effect on each of the 4 night calls
    return withCat.problems.length === 1 && checkModuleEffects([many]).problems.length === 3;
  })());
  check("the fixture boards hold the catalog as readCatalog normalizes it, as the deployed engine does: a number attribute written \"2\" is 2", (() => {
    const hooks = `  /** @rule 505 */\n  night(ctx) {\n    const e = ctx.catalog.find((x) => x.id === "I1");\n    return e ? ctx.players.map((p) => effects.grant(p.ref, "I1", attr(e, "pack"))) : [];\n  },`;
    const attrs = `\nexport const attributes = [{ key: "pack", type: "number", kinds: ["item"], whole: true, min: 1 }];\n`;
    const cat = JSON.stringify([{ id: "I1", kind: "item", name: "Pinecone", attrs: { pack: "2" } }]);
    try {
      const dir = pjoin(tree("fxc", (d) => { withHooks(hooks)(d); put(d, "rules/505.ts", readFileSync(pjoin(d, "rules/505.ts"), "utf8").replace("defineRule, effects }", "defineRule, effects, attr }") + attrs); put(d, "catalog.json", cat); }), "fxc");
      const c = quiet(() => checkTree(dir, "fxc", { skipTests: true }));
      return c.effects?.calls > 0;
    } catch (e) { console.log(String(e.message).slice(-600)); return false; }
  })());
  check("onJoin runs with the joiner already in ctx.players, as verify.ts does: a rule that looks the joiner up gets a real player", (() => {
    const looksUp = { rule: 515, onJoin: (ctx, { ref }) => { const me = ctx.players.find((p) => p.ref === ref); return [{ type: "grant", player: me.ref, entry: "I1", count: 1 }]; } };
    const r = checkModuleEffects([looksUp], { catalog: [{ id: "I1", kind: "item", name: "Pinecone", attrs: {} }] });
    return r.problems.length === 0 && r.skipped.length === 0 && r.calls > 0;
  })());
  check("the night fixture passes applied as numbers, as the host does (api.d.ts applied: number[]): a once id built from them is lower case and passes", (() => {
    const byNumber = { rule: 514, night: (ctx, { applied }) => applied.flatMap((n) => ctx.players.map((p) => ({ type: "grant", player: p.ref, entry: "I1", count: 1, once: `p${n}-gift` }))) };
    const r = checkModuleEffects([byNumber], { catalog: [{ id: "I1", kind: "item", name: "Pinecone", attrs: {} }] });
    return r.problems.length === 0 && r.calls > 0;
  })());
  check("validateEffect and validateEffects are exported from promptocracy/engine/testing, and are the engine's own", testingValidateEffect === validateEffect && testingValidateEffects !== undefined
    && testingValidateEffect(effects.grant("a", "I1", 1, { once: "w11-pinecone-1" })) === null && testingValidateEffect(effects.grant) !== null
    && testingValidateEffect({ type: "grant", player: "a", entry: "I1", count: { once: "x" } }) !== null && testingValidateEffects([effects.grant("a", "I1")]) === null && testingValidateEffects([{ type: "nope" }]) !== null);
  check("a game's own test can import them and run in the build's sandbox (promptocracy/engine/testing)", (() => {
    const test = `import { test } from "node:test";\nimport assert from "node:assert/strict";\nimport { validateEffect, validateEffects } from "promptocracy/engine/testing";\nimport { effects } from "promptocracy/engine";\nimport rule from "./505.ts";\n`
      + `test("505 (fixture): the grants it returns are well formed", () => {\n  const out = (rule as any).night({ players: [{ ref: "a" }] });\n  assert.equal(validateEffects(out), null);\n  assert.equal(validateEffect(effects.grant("a", "I1", 1, { once: "ok-1" })), null);\n  assert.notEqual(validateEffect({ type: "grant", player: "a", entry: "I1", count: { once: "ok-1" } }), null);\n});\n`;
    const dir = pjoin(tree("fxt", (d) => { withHooks(GOOD)(d); put(d, "rules/505fx.test.ts", test); }), "fxt");
    try { const c = quiet(() => checkTree(dir, "fxt")); return /passed/.test(c.tests); } catch (e) { console.log(String(e.message).slice(-600)); return false; }
  })());
}

check("the real manifest lists Rickshaw Game 1 at busterbenson/promptocracy-rickshaw", (() => {
  const mf = JSON.parse(readFileSync(pjoin(ROOT, "games.manifest.json"), "utf8"));
  return mf.engine === 1 && J(Object.keys(mf.games)) === J(["rickshaw-1"]) && mf.games["rickshaw-1"].repo === "busterbenson/promptocracy-rickshaw" && J(Object.keys(mf.games["rickshaw-1"]).sort()) === J(["repo", "supervisor"]);   // "supervisor": what the night supervisor may do for the game (moderator/supervisor.mjs flagsFor)
})());
check("src/generated is gitignored (it is built, never committed)", /^src\/generated\/$/m.test(readFileSync(pjoin(ROOT, ".gitignore"), "utf8")));


console.log("heal, today (rules 601.1, 601.4, 609.2; capabilities heal, today)");
{
  const P2 = (ref, hearts, state = "living") => ({ ref, x: 0, y: 0, z: 0, hearts, state, deadDay: state === "living" ? null : 3 });
  const grid2 = makeTiles([{ x: 0, y: 0, z: 0 }]);
  const run = (e, ps, maxHearts) => applyBoard({ n: 4, effects: e, players: ps, creatures: [], catalog: [], tiles: grid2, nextId: 1, ...(maxHearts ? { maxHearts } : {}) });
  const hearts = (r, ref) => r.players.find((p) => p.ref === ref).hearts;
  check("heal: validates a player and 1 to 20 whole hearts (0, negative, 21, 1.5, a missing player are refused); the constructor defaults to 1; it is an afterAction and a night effect",
    validateEffect(effects.heal("a", 2)) === null && validateEffect(effects.heal("a")) === null && effects.heal("a").hearts === 1 && [0, -1, 21, 1.5, "1", undefined].every((h) => validateEffect({ type: "heal", player: "a", hearts: h }) !== null)
    && validateEffect({ type: "heal", hearts: 1 }) !== null && validateEffect({ type: "heal", player: "", hearts: 1 }) !== null && APPLIED_EFFECTS.includes("heal") && NIGHT_EFFECTS.includes("heal"));
  const h1 = run([effects.heal("a", 1)], [P2("a", 2)]);
  check("applyBoard heal: a hurt player gets 1 heart back (op carries hearts, from, left); at max (3) nothing happens and no op; a heal of 2 at 2 of 3 stops at the max (gains 1, never above it)",
    hearts(h1, "a") === 3 && J(h1.ops) === J([{ op: "heal", player: "a", hearts: 1, from: 2, left: 3 }]) && run([effects.heal("a", 1)], [P2("a", 3)]).ops.length === 0 && J(run([effects.heal("a", 2)], [P2("a", 2)]).ops) === J([{ op: "heal", player: "a", hearts: 1, from: 2, left: 3 }]));
  check("applyBoard heal: the max is the game's hearts.start (maxHearts 5: 3 + 1 = 4; 4 + 5 stops at 5); two heals in a row build on each other and stop at the max",
    hearts(run([effects.heal("a", 1)], [P2("a", 3)], 5), "a") === 4 && hearts(run([effects.heal("a", 5)], [P2("a", 4)], 5), "a") === 5 && hearts(run([effects.heal("a", 1), effects.heal("a", 1), effects.heal("a", 1)], [P2("a", 1)]), "a") === 3 && run([effects.heal("a", 1), effects.heal("a", 1), effects.heal("a", 1)], [P2("a", 1)]).ops.length === 2);
  const dead = run([effects.heal("a", 1), effects.heal("g", 1)], [P2("a", 0, "dead"), P2("g", 0, "ghost")]);
  check("applyBoard heal: never revives: a dead player and a Ghost stay at 0 hearts with no op and the state unchanged; a heal for a player not in the game throws",
    hearts(dead, "a") === 0 && hearts(dead, "g") === 0 && dead.ops.length === 0 && dead.players.find((p) => p.ref === "a").state === "dead" && (() => { try { run([effects.heal("zz", 1)], [P2("a", 1)]); return false; } catch (x) { return /no player zz/.test(x.message); } })());
  check("a bite then a heal in one night: the heal builds on the bitten total (3 - 2 = 1, + 1 = 2); a heal then a bite that kills still kills (the heal does not pre-empt it)",
    hearts(run([effects.bite({ player: "a" }, 2), effects.heal("a", 1)], [P2("a", 3)]), "a") === 2 && run([effects.heal("a", 1), effects.bite({ player: "a" }, 3)], [P2("a", 2)]).died.join() === "a");
  const ctx0 = makeContext({ now: "t", settings: {} });
  check("ctx.today is on every context, empty when nothing is given, deep-frozen", J(ctx0.today) === J({ gives: [], pickups: [], moves: [], strikes: [] }) && Object.isFrozen(ctx0.today) && Object.isFrozen(ctx0.today.gives));
  const ctx1 = makeContext({ now: "t", settings: {}, today: { gives: [{ giver: "a", entry: "I1", to: { player: "b" } }, { giver: "c", entry: "I1", to: { creature: 4, entry: "C1" } }], pickups: [{ player: "a", entry: "I1", extra: 1 }], moves: [{ player: "b", from: { x: 1, y: 2 } }] } });
  check("ctx.today carries the gives (to a player, or to a creature with its entry), the pickups and the moves (z defaults to 0), in the order given, and drops any other field",
    J(ctx1.today.gives) === J([{ giver: "a", to: { player: "b" }, entry: "I1" }, { giver: "c", to: { creature: 4, entry: "C1" }, entry: "I1" }]) && J(ctx1.today.pickups) === J([{ player: "a", entry: "I1" }]) && J(ctx1.today.moves) === J([{ player: "b", from: { x: 1, y: 2, z: 0 } }]) && Object.isFrozen(ctx1.today.moves[0].from));
  const first = m(609, { afterAction: (c, a) => c.today.gives.some((g) => g.to.creature !== undefined) ? [] : [effects.points(a.ref, 3, "first")] });
  const R = assembleRules([m(107, { applyOrder: (_c, p) => p }), m(505, { spawnTile: () => null }), first]);
  check("a rule that reads ctx.today gives points to the first giver to a creature only; the points effect is allowed after an action",
    J(R.afterAction(ctx0, { ref: "a" }, { kind: "give_creature" })) === J([{ type: "points", player: "a", delta: 3, reason: "first" }]) && R.afterAction(ctx1, { ref: "a" }, { kind: "give_creature" }).length === 0 && APPLIED_EFFECTS.includes("points"));
}

{
  // a game test reads its own catalog through loadGame (Rickshaw's House test: the catalog's S1 is 4x4); a game with no catalog.json has none
  const g = await loadGame(pathToFileURL(pjoin(ROOT, "tests/fixtures/games/granted/rules/x.test.ts")).href);
  const none = scratchDir("promptocracy-loadgame-");
  mkdirSync(pjoin(none, "rules"));
  for (const f of ["RULES.md", "settings.json"]) cpSync(pjoin(ROOT, "tests/fixtures/games/granted", f), pjoin(none, f));
  const g0 = await loadGame(pathToFileURL(pjoin(none, "rules/x.test.ts")).href);
  check("loadGame returns the game's catalog.json entries (and [] for a game with none)", Array.isArray(g.catalog) && g.catalog.length > 0 && g.catalog.every((e) => typeof e.id === "string") && Array.isArray(g0.catalog) && g0.catalog.length === 0 && g.rulesMd.length > 0);
}

{
  // Site panels (rule 702.1; capability site-panels): a rule turns on a panel of the site, guarded; the Era record (capability era); the rules that make the moon a condition.
  const mk = (rule, hooks) => defineRule({ rule, ...hooks });
  const rs = (...mods) => assembleRules([one, order, ...mods]);
  const feat = [{ id: "F1", kind: "feature", name: "Day Info Card", madeBy: "W22", attrs: {} }, { id: "I1", kind: "item", name: "Flower", attrs: {} }];
  const ctx = (o = {}) => makeContext({ now: "t", settings: DEFAULT_SETTINGS, catalog: feat, day: 5, tiles: makeTiles([]), rng: seededRng("p"), ...o });
  const card = (o = {}) => ({ panel: "day-info-card", entry: "F1", emoji: "🌕", era: 2, day: 5, rules: [712], ...o });
  const ask = (mods, c = ctx()) => rs(...mods).sitePanels(c, { ref: "a" });
  check("sitePanels: no module answers an empty list; a rule's panel comes back cleaned, with the number of the rule that turned it on; a field the panel does not have is dropped",
    ask([]).panels.length === 0 && J(ask([mk(711, { sitePanels: () => [{ ...card(), secret: "x" }] })]).panels) === J([{ panel: "day-info-card", entry: "F1", emoji: "🌕", era: 2, day: 5, rules: [712], rule: 711 }]));
  check("sitePanels: one panel of a kind, the lowest rule number's; undefined and null say nothing",
    J(ask([mk(720, { sitePanels: () => [card({ emoji: "🌑" })] }), mk(711, { sitePanels: () => [card()] }), mk(730, { sitePanels: () => undefined }), mk(740, { sitePanels: () => null })]).panels.map((p) => [p.rule, p.emoji])) === J([[711, "🌕"]]));
  const refused = (hook) => { const r = ask([mk(711, { sitePanels: hook })]); return r.panels.length === 0 && r.problems.length === 1 && r.problems[0].rule === 711 ? r.problems[0].message : null; };
  check("sitePanels: a panel the site can't draw, an entry that is not a feature, an entry not in the catalog, a bad emoji, Era, day or rule list is refused with the rule's number and never thrown",
    /has no panel called/.test(refused(() => [{ panel: "sparkles", entry: "F1" }])) && /not a feature/.test(refused(() => [card({ entry: "I1" })])) && /not a feature/.test(refused(() => [card({ entry: "F9" })]))
    && /emoji/.test(refused(() => [card({ emoji: "" })])) && /emoji/.test(refused(() => [card({ emoji: "123456789" })])) && /Era number/.test(refused(() => [card({ era: 0 })])) && /day number/.test(refused(() => [card({ day: -1 })]))
    && /rule numbers/.test(refused(() => [card({ rules: [5] })])) && /rule numbers/.test(refused(() => [card({ rules: Array.from({ length: 21 }, (_, i) => 100 + i) })])) && /must be an object/.test(refused(() => ["x"])));
  check("sitePanels: a handler that throws, or answers something that is not a list, is a problem naming its rule; the other rules' panels still come",
    (() => { const r = ask([mk(711, { sitePanels: () => { throw new Error("boom"); } }), mk(712, { sitePanels: () => ({}) }), mk(713, { sitePanels: () => [card()] })]);
      return r.panels.length === 1 && r.panels[0].rule === 713 && r.problems.map((x) => x.rule).join() === "711,712" && /boom/.test(r.problems[0].message) && /list of panels/.test(r.problems[1].message); })());
  check("sitePanels: a panel with a throwing getter costs only itself; the same rule's other panel and every other rule's panels still come (a list with a hole is a problem too)",
    (() => { const bad = card(); Object.defineProperty(bad, "panel", { get() { throw new Error("getter"); } }); const r = ask([mk(711, { sitePanels: () => [bad, card()] }), mk(712, { sitePanels: () => [{ panel: "day-info-card", entry: "F1", emoji: "x", era: null, day: null }] })]);
      return r.panels.length === 1 && r.panels[0].rule === 711 && r.problems.length === 1 && /getter/.test(r.problems[0].message) && ask([mk(711, { sitePanels: () => [, card()] })]).problems.length === 1; })());
  const bar = (o = {}) => ({ panel: "inventory-bar", entry: "F2", ...o });
  const feat2 = [...feat, { id: "F2", kind: "feature", name: "Inventory Bar", madeBy: "W20", attrs: {} }];
  const askBar = (hook) => ask([mk(711, { sitePanels: hook })], ctx({ catalog: feat2 }));
  check("sitePanels: the inventory-bar panel has no data (a field a rule adds is dropped), carries the rule that turned it on, and comes with the Day Info Card side by side",
    J(askBar(() => [bar({ emoji: "x", items: ["I1"] })]).panels) === J([{ panel: "inventory-bar", entry: "F2", rule: 711 }])
    && J(askBar(() => [bar(), card()]).panels.map((p) => p.panel)) === J(["inventory-bar", "day-info-card"]));
  check("sitePanels: the inventory-bar panel's entry must be a feature of the catalog (an item or an unknown entry is refused with the rule's number), and a panel kind the site can't draw is still refused",
    [askBar(() => [bar({ entry: "I1" })]), askBar(() => [bar({ entry: "F9" })]), askBar(() => [bar({ entry: undefined })]), askBar(() => [{ panel: "inventory-bars", entry: "F2" }])].every((r) => r.panels.length === 0 && r.problems.length === 1 && r.problems[0].rule === 711)
    && /not a feature/.test(askBar(() => [bar({ entry: "I1" })]).problems[0].message) && /has no panel called/.test(askBar(() => [{ panel: "inventory-bars", entry: "F2" }]).problems[0].message));
  check("moonRules: the rules that answer moonCondition, in rule order, true or false; undefined and null are not moon rules; a rule that throws or answers a non-boolean is a problem and left out",
    (() => { const r = rs(mk(740, { moonCondition: () => true }), mk(720, { moonCondition: () => false }), mk(730, { moonCondition: () => undefined }), mk(750, { moonCondition: () => { throw new Error("no moon"); } }), mk(760, { moonCondition: () => "yes" })).moonRules(ctx());
      return J(r.rules) === J([{ rule: 720, active: false }, { rule: 740, active: true }]) && r.problems.map((x) => x.rule).join() === "750,760"; })());
  check("sitePanels hands the hook {moonRules} (frozen, with who is active) so a rule can list the rules active because of the moon",
    (() => { let seen; ask([mk(711, { moonCondition: () => true }), mk(712, { moonCondition: () => false }), mk(713, { sitePanels: (c, v, info) => { seen = [v, info, Object.isFrozen(info.moonRules)]; return []; } })]); return J(seen[0]) === J({ ref: "a" }) && J(seen[1]) === J({ moonRules: [{ rule: 711, active: true }, { rule: 712, active: false }] }) && seen[2]; })());
  check("both hooks are wired and each module's other handlers are untouched", HOOKS.sitePanels.wired && HOOKS.moonCondition.wired && HOOKS.sitePanels.mode === "sequence");
  check("ctx.era is the Era in play, frozen, null when none; a missing field reads as null", J(ctx().era) === "null" && J(ctx({ era: { era: 2, name: "Dawn", champion: "a", startedDay: 3 } }).era) === J({ era: 2, name: "Dawn", champion: "a", startedDay: 3 })
    && J(ctx({ era: { era: 1 } }).era) === J({ era: 1, name: null, champion: null, startedDay: null }) && Object.isFrozen(ctx({ era: { era: 1 } }).era));
}
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
