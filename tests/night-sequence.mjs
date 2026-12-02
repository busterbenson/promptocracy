// The night's rules run one at a time (rule 602.6), in plain node: each rule is given the board as the rules before it left it. Three parts:
//   1. the engine: a later rule sees an earlier rule's step, appearance (with its id), move, bite, death, gone creature and structure; the result is the same as applying the joined list once.
//   2. the fixture game `housed` (602 hostile creatures, 603 death, 606 Pancake): the collision a code review found, before and after.
//   3. rule 603 (Ghosts) under sequencing: a player who died tonight does not rise tonight; nothing else changes meaning.
// Run: node tests/night-sequence.mjs. Nothing here touches Cloudflare or a database.
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { assembleRules, effects, makeContext, makeTiles } from "../src/engine/hooks.js";
import { applyBoard, createBoard, runNight } from "../src/engine/board-night.js";
import { DEFAULT_SETTINGS, getSettings, validateSettings } from "../src/lib/settings.js";
import { islandCoords } from "../src/lib/geometry.js";
import { makeCtx } from "../src/engine/testing.js";
import { eraEndedOf } from "../src/engine/capabilities/era-ended.js";

let pass = 0, fail = 0;
const check = (name, ok, detail = "") => { if (ok) { pass++; console.log(`  ok    ${name}`); } else { fail++; console.log(`  FAIL  ${name}${detail ? "  -> " + detail : ""}`); } };
const J = JSON.stringify;
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const t = (x, y, z = 0) => ({ x, y, z });
const grid = makeTiles(islandCoords(8, 8).map(([x, y]) => ({ x, y, z: 0 })));
const P = (ref, x, y, o = {}) => ({ ref, color: "teal", x, y, z: 0, hearts: 3, state: "living", deadDay: null, ...o });
const withoutRule = (list) => list.map(({ rule, ...e }) => e);

// ---- 1. the engine ----------------------------------------------------------------------------------------------------------------
console.log("the engine: a later rule sees what the earlier ones did");
{
  const catalog = [
    { id: "C1", kind: "creature", name: "Blob", attrs: { temper: "hostile", hearts: 3 } },
    { id: "C2", kind: "creature", name: "Cat", attrs: { hearts: 1 } },
    { id: "S1", kind: "structure", name: "House", attrs: { size: { w: 2, h: 1 } } },
  ];
  let seen = null;
  // Rule 610 acts on every kind of thing the board has; rule 611 looks and records what ctx showed it.
  const a = { rule: 610, night: (ctx) => [effects.step(1, t(1, 1)), effects.appear("C1", t(3, 3)), effects.move("a", t(0, 1), "A"), effects.bite({ player: "b" }, 1), effects.bite({ creature: 2 }, 1), effects.rest(1), effects.place("S1", t(-3, -3))] };
  const b = { rule: 611, night: (ctx) => { seen = ctx; return [effects.step(ctx.nextCreatureId - 1, t(3, 2))]; } };
  const rules = assembleRules([{ rule: 107, applyOrder: (_c, p) => p }, { rule: 505, spawnTile: () => null }, a, b]);
  const init = () => ({
    players: [P("a", 0, 0, { score: 7 }), P("b", 2, 2, { hearts: 1 }), P("c", -2, -2)],
    creatures: [{ id: 1, entry: "C1", x: 0, y: 2, z: 0, hearts: 3, resting: false, restsNight: null }, { id: 2, entry: "C2", x: 1, y: 3, z: 0, hearts: 1, resting: false, restsNight: null }, { id: 3, entry: "C1", x: -1, y: 0, z: 0, hearts: 3, resting: true, restsNight: 4 }],
  });
  const mk = (extra) => makeContext({ day: 4, now: "x", settings: getSettings({}), catalog, tiles: grid, rng: () => 0, ...extra });
  const base = { day: 4, now: "x", settings: getSettings({}), catalog, tiles: grid, rng: () => 0 };
  const start = init();
  const ctx0 = mk({ players: start.players, creatures: start.creatures });
  const board = createBoard({ n: 4, tiles: grid, catalog: ctx0.catalog, nextId: 4, ...init() });
  const joined = runNight(rules, board, { ctx: ctx0, base, info: { applied: [] } });
  const at = (list, ref) => list.find((p) => p.ref === ref);
  const cr = (id) => seen.creatures.find((c) => c.id === id);
  check("rule 611 saw rule 610's step: creature 1 stands on (1,1), not on (0,2)", cr(1)?.x === 1 && cr(1)?.y === 1, J(seen.creatures));
  check("it saw the creature that appeared, with its id, and the next id moved on", cr(4)?.entry === "C1" && cr(4)?.x === 3 && cr(4)?.y === 3 && seen.nextCreatureId === 5, J([seen.creatures, seen.nextCreatureId]));
  check("it saw the move: player a is on (0,1); score and colour carried over", at(seen.players, "a").x === 0 && at(seen.players, "a").y === 1 && at(seen.players, "a").score === 7 && at(seen.players, "a").color === "teal");
  check("it saw the bite and the death: player b has 0 hearts, is dead on day 4, and is no longer living", at(seen.players, "b").hearts === 0 && at(seen.players, "b").state === "dead" && at(seen.players, "b").living === false && at(seen.players, "b").deadDay === 4, J(at(seen.players, "b")));
  check("it saw the creature that died leave the board (603.2)", !cr(2));
  check("it saw the structure placed, with an id of its own", seen.structures.length === 1 && seen.structures[0].entry === "S1" && seen.structures[0].x === -3 && seen.structures[0].w === 2 && seen.structures[0].id < 0, J(seen.structures));
  check("a creature that rests tonight rests the NEXT night (602.5): it is not resting for the rule that follows; one that was resting still is", cr(1).resting === false && cr(3).resting === true);
  check("the rest of the board is as it was", at(seen.players, "c").x === -2 && cr(3).x === -1 && seen.day === 4 && seen.settings["creatures.bite"] === 1);
  check("rule 611 acted on the appeared creature by the id the ctx gave it, and the board took it", board.result().creatures.find((c) => c.id === 4).x === 3 && board.result().creatures.find((c) => c.id === 4).y === 2);
  check("the joined list is every rule's effects, in rule order, each tagged with its rule", joined.length === 8 && joined.slice(0, 7).every((e) => e.rule === 610) && joined[7].rule === 611);
  const once = applyBoard({ n: 4, effects: joined, tiles: grid, catalog: ctx0.catalog, nextId: 4, ...init() });
  const seq = board.result();
  check("the batch is the same as applying the joined list once: ops, players, creatures, structures, deaths", J(seq.ops) === J(once.ops) && J(seq.players) === J(once.players) && J(seq.creatures) === J(once.creatures) && J(seq.structures) === J(once.structures) && J(seq.died) === J(once.died), J([seq.ops, once.ops]));
  // without the callback every rule sees the ctx it was given (how a game's own tests call rules.night)
  seen = null;
  rules.night(ctx0, { applied: [] });
  check("called with no callback, rule 611 sees the ctx the night started with, as before", seen.creatures.find((c) => c.id === 1).x === 0 && seen.nextCreatureId === 4 && seen.players.find((p) => p.ref === "b").hearts === 1);
  // each rule's effects are still validated on their own, naming the rule
  let msg = ""; try { runNight(assembleRules([{ rule: 107, applyOrder: (_c, p) => p }, { rule: 505, spawnTile: () => null }, a, { rule: 612, night: () => [effects.champion("a", "x")] }]), createBoard({ n: 4, tiles: grid, catalog: ctx0.catalog, nextId: 4, ...init() }), { ctx: ctx0, base, info: { applied: [] } }); } catch (e) { msg = e.message; }
  check("a rule's bad effect is refused naming that rule, not dropped", /rule 612 \(night\) failed.*can't be returned by night/.test(msg), msg);
  // an effect the board refuses still throws, so a night is never quietly half-applied
  let thrown = ""; try { runNight(assembleRules([{ rule: 107, applyOrder: (_c, p) => p }, { rule: 505, spawnTile: () => null }, { rule: 613, night: () => [effects.step(99, t(1, 1))] }]), createBoard({ n: 4, tiles: grid, catalog: ctx0.catalog, nextId: 4, ...init() }), { ctx: ctx0, base, info: { applied: [] } }); } catch (e) { thrown = e.message; }
  check("an effect the board can't take (a creature that isn't there) still throws", /no creature 99/.test(thrown), thrown);
  // the backstop stays: two steps onto one tile are skipped and logged
  const back = applyBoard({ n: 4, effects: [effects.step(1, t(1, 1)), effects.step(2, t(1, 1))], tiles: grid, catalog: ctx0.catalog, nextId: 4, ...init() });
  check("the backstop stays: a step onto a tile already taken is skipped and logged (step_refused)", back.ops[1].op === "step_refused" && back.creatures.find((c) => c.id === 2).x === 1 && back.creatures.find((c) => c.id === 2).y === 3);
}

// ---- 1b. holdings travel through the night's snapshots (creature-items, rule 704.1) ------------------------------------------------------
console.log("creature-items: a creature's holdings are in the ctx of every night rule, and a creature that appears tonight holds nothing");
{
  const catalog = [{ id: "C1", kind: "creature", name: "Blob", attrs: { temper: "hostile", hearts: 3 } }, { id: "I1", kind: "item", name: "Flower", attrs: {} }];
  let seen = null;
  const a = { rule: 610, night: () => [effects.step(1, t(1, 1)), effects.appear("C1", t(3, 3))] };
  const b = { rule: 611, night: (ctx) => { seen = ctx; return []; } };
  const rules = assembleRules([{ rule: 107, applyOrder: (_c, p) => p }, { rule: 505, spawnTile: () => null }, a, b]);
  const creatures = [{ id: 1, entry: "C1", x: 0, y: 2, z: 0, hearts: 3, resting: false, restsNight: null, items: { I1: 1 } }];
  const base = { day: 4, now: "x", settings: getSettings({}), catalog, tiles: grid, rng: () => 0 };
  const ctx0 = makeContext({ ...base, players: [P("a", 0, 0)], creatures });
  const board = createBoard({ n: 4, tiles: grid, catalog: ctx0.catalog, nextId: 2, players: [P("a", 0, 0)], creatures });
  runNight(rules, board, { ctx: ctx0, base, info: { applied: [] } });
  check("rule 611 sees creature 1 (stepped by rule 610) still holding its Flower: items.I1 === 1", seen.creatures.find((c) => c.id === 1).items.I1 === 1 && seen.creatures.find((c) => c.id === 1).x === 1, J(seen.creatures));
  check("the creature that appeared tonight holds nothing ({}), and the first ctx had the holding too", J(seen.creatures.find((c) => c.id === 2).items) === "{}" && ctx0.creatures[0].items.I1 === 1);
}

// ---- 1b. W14 (D1): the Era that ended tonight (capability era-ended, rule 402.3) -------------------------------------------------------
console.log("ctx.eraEnded: the Era the night's count closed, read by night rules");
{
  const row = { n: 2, name: "The Dry Era", champion_id: "p7", ended_day: 4 };
  const seen = [];
  // 609 acts BEFORE 614 in rule order and records what it saw; 614 reads ctx.eraEnded and removes the structure; 615 runs after the board has changed and sees it too.
  const early = { rule: 609, night: (ctx) => { seen.push(["609", ctx.eraEnded]); return []; } };
  const closes = { rule: 614, night: (ctx) => { seen.push(["614", ctx.eraEnded]); return ctx.eraEnded ? ctx.structures.map((s) => effects.remove({ structure: s.id })) : []; } };
  const late = { rule: 615, night: (ctx) => { seen.push(["615", ctx.eraEnded, ctx.structures.length]); return []; } };
  const rules = assembleRules([{ rule: 107, applyOrder: (_c, p) => p }, { rule: 505, spawnTile: () => null }, early, closes, late]);
  const catalog = [{ id: "S6", kind: "structure", name: "Mole Hole", attrs: { size: { w: 1, h: 1 } } }];
  const run = (eraEnded) => {
    seen.length = 0;
    const base = { day: 4, now: "x", settings: getSettings({}), catalog, tiles: grid, rng: () => 0, eraEnded };
    const init = { n: 4, players: [P("a", 0, 0)], creatures: [], catalog, tiles: grid, nextId: 1, structures: [{ id: 5, entry: "S6", x: 1, y: 1, z: 0, w: 1, h: 1 }, { id: 6, entry: "S6", x: 2, y: 2, z: 0, w: 1, h: 1 }] };
    const board = createBoard(init);
    runNight(rules, board, { ctx: makeContext({ ...base, ...board.snapshot() }), base, info: { applied: [] } });
    return board.result();
  };
  const ended = run(eraEndedOf(row));
  check("a night an Era ends in: every night rule sees it, {era, name, champion, day}", seen.length === 3 && seen.every(([, e]) => J(e) === J({ era: 2, name: "The Dry Era", champion: "p7", day: 4 })), J(seen));
  check("a rule acting on it (614) removes both structures, and a rule after it sees the board they left and still sees the Era", ended.ops.filter((o) => o.op === "remove").length === 2 && seen[2][2] === 0 && seen[2][1]?.era === 2, J(ended.ops));
  const normal = run(null);
  check("a normal night gives null to every rule, and the acting rule does nothing", seen.length === 3 && seen.every(([, e]) => e === null) && normal.ops.filter((o) => o.op === "remove").length === 0, J(seen));
  check("ctx.eraEnded is null when the host passes nothing (a turn guard's light context, a test ctx)", makeCtx().eraEnded === null && makeContext({ day: 1, now: "x", settings: getSettings({}), tiles: grid }).eraEnded === null);
  check("eraEndedOf: no row is null; a row with no name or champion keeps them null", eraEndedOf(null) === null && J(eraEndedOf({ n: 1, ended_day: 3 })) === J({ era: 1, name: null, champion: null, day: 3 }));
}

// ---- 2. the fixture game housed -----------------------------------------------------------------------------------------------------
console.log("housed: the Blob (602) and Pancake (606) can no longer pick one tile");
const HOUSED = join(ROOT, "tests/fixtures/games/housed");
const mods = [];
for (const f of readdirSync(join(HOUSED, "rules")).filter((f) => /^\d+\.ts$/.test(f)).sort((x, y) => parseInt(x) - parseInt(y))) mods.push((await import(pathToFileURL(join(HOUSED, "rules", f)).href)).default);
const housed = assembleRules(mods);
const hcat = JSON.parse(readFileSync(join(HOUSED, "catalog.json"), "utf8")).map((e) => ({ ...e, requester: e.madeBy === "W2" ? "owner" : null }));
const hostile = hcat.find((e) => e.attrs?.temper === "hostile"), pancake = hcat.find((e) => e.name === "Pancake");
/** One night of housed on a scripted rng (each call answers the next value, then the last). Returns the board, the joined effects and what each creature ended on. */
function housedNight({ players, creatures, rolls, sequenced, day = 4, n = 4 }) {
  let i = 0; const rng = () => rolls[Math.min(i++, rolls.length - 1)];
  const base = { day, now: "x", settings: getSettings({}), catalog: hcat, tiles: grid, rng, biteRules: mods };
  const ctx = makeContext({ ...base, players, creatures });
  const board = createBoard({ n, tiles: grid, catalog: ctx.catalog, nextId: 1 + Math.max(0, ...creatures.map((c) => c.id)), players: players.map((p) => ({ ...p })), creatures: creatures.map((c) => ({ ...c, restsNight: null })) });
  const eff = sequenced ? runNight(housed, board, { ctx, base, info: { applied: [1] } }) : housed.night(ctx, { applied: [1] });
  if (!sequenced) board.apply(eff);
  return { eff, res: board.result() };
}
{
  // Codex's scenario: the Blob at (0,0), Pancake at (2,0), her owner at (-4,0), another player at (3,0); the Blob's tie roll 0, then Pancake's 0.34 (two steps), then ties 0.
  const players = [P("owner", -4, 0), P("other", 3, 0)];
  const creatures = [{ id: 1, entry: hostile.id, x: 0, y: 0, z: 0, hearts: 3, resting: false }, { id: 2, entry: pancake.id, x: 2, y: 0, z: 0, hearts: 3, resting: false }];
  const rolls = [0, 0.34, 0, 0];
  const before = housedNight({ players, creatures, rolls, sequenced: false }), after = housedNight({ players, creatures, rolls, sequenced: true });
  const steps = (r) => r.res.ops.filter((o) => /step/.test(o.op)).map((o) => `${o.op === "step" ? "" : "REFUSED "}${o.id}:${o.x},${o.y}`);
  check("before: the Blob and Pancake both chose (1,-1); Pancake's step was refused and she stayed where she was", J(steps(before)) === J(["1:1,-1", "REFUSED 2:1,-1", "REFUSED 2:0,-2"]), J(steps(before)));
  check("after: the Blob steps to (1,-1), Pancake routes around it to (1,0) then (0,-1), and nothing was refused", J(steps(after)) === J(["1:1,-1", "2:1,0", "2:0,-1"]) && !after.res.ops.some((o) => o.op === "step_refused"), J(steps(after)));
  check("after: no two pieces end on one tile", new Set([...after.res.players, ...after.res.creatures].map((p) => `${p.x},${p.y}`)).size === 4);
  // rolls where the old way ends with the same Pancake step count but her path differs only because the Blob left a tile: she may step onto the tile it vacated
  const vac = housedNight({ players, creatures, rolls: [0, 0.34, 0.34, 0.34], sequenced: true }).res.ops.filter((o) => o.op === "step" && o.id === 2).map((o) => `${o.x},${o.y}`);
  check("a tile the Blob has left is empty for Pancake (she may step onto (0,0) once it has gone)", J(vac) === J(["1,0", "0,0"]), J(vac));
}

// ---- 3. rule 603 under sequencing ---------------------------------------------------------------------------------------------------------
console.log("603: a player who died tonight does not rise tonight; nothing else changes");
{
  // Ghost-rise: died on day 1, now day 4 (death.ghost_days 3): rises. Died tonight (day 4): the Blob bites the last heart; 603 sees them dead with deadDay 4 and must not rise them.
  const players = [P("a", 0, 1, { hearts: 1 }), P("g", -3, -3, { state: "dead", hearts: 0, deadDay: 1 }), P("owner", 3, 3), P("late", -4, 3, { state: "dead", hearts: 0, deadDay: 3 })];
  const creatures = [{ id: 1, entry: hostile.id, x: 0, y: 0, z: 0, hearts: 3, resting: false }];
  const run = (sequenced) => { let i = 0; const rolls = [0, 0, 0]; const rng = () => rolls[Math.min(i++, 2)];
    const base = { day: 4, now: "x", settings: getSettings({}), catalog: hcat, tiles: grid, rng, biteRules: mods };
    const ctx = makeContext({ ...base, players, creatures });
    const board = createBoard({ n: 4, tiles: grid, catalog: ctx.catalog, nextId: 2, players: players.map((p) => ({ ...p })), creatures: creatures.map((c) => ({ ...c, restsNight: null })) });
    const eff = sequenced ? runNight(housed, board, { ctx, base, info: { applied: [1] } }) : housed.night(ctx, { applied: [1] });
    if (!sequenced) board.apply(eff);
    return { eff, res: board.result() }; };
  const old = run(false), seq = run(true);
  check("the Blob bites a to death; the Ghost-to-be g rises; late (died yesterday) and a (died tonight) do not", seq.res.died.join() === "a" && seq.res.rose.join() === "g" && !seq.res.rose.includes("a") && !seq.res.rose.includes("late"), J([seq.res.died, seq.res.rose]));
  check("the ops and the final board are identical with and without sequencing (nothing but a collision changes)", J(withoutRule(seq.eff)) === J(withoutRule(old.eff)) && J(seq.res.ops) === J(old.res.ops) && J(seq.res.players) === J(old.res.players), J([withoutRule(seq.eff), withoutRule(old.eff)]));
  // The night runs on its own day (the day rolls over after the board, src/lib/day.ts), so a death tonight has deadDay = ctx.day; 603.3 needs deadDay + death.ghost_days <= day, and the
  // setting is at least 1, so tonight's death can't rise tonight whatever the rule order is.
  check("death.ghost_days of 0 is refused by the settings, so 603.3 can never rise someone on the night they died", validateSettings({ ...DEFAULT_SETTINGS, "death.ghost_days": 0 }).length === 1 && validateSettings({ ...DEFAULT_SETTINGS, "death.ghost_days": 1 }).length === 0);
}

// ---- 4. grants at night (rule 704.1, capability item-grants) -------------------------------------------------------------------------------
console.log("grant at night: a later rule sees the holdings; a once-grant reaches a player once");
{
  const catalog = [{ id: "I1", kind: "item", name: "Flower", attrs: {} }, { id: "C1", kind: "creature", name: "Blob", attrs: { hearts: 3 } }];
  let seen = null;
  const a = { rule: 610, night: () => [effects.grant("a", "I1", 2), effects.grant("b", "I1", 1, { once: "pack" }), effects.grant("a", "I1", 1, { once: "pack" })] };
  const b = { rule: 611, night: (ctx) => { seen = ctx; return [effects.grant("b", "I1", 5, { once: "pack" }), effects.grant("b", "I1", 1)]; } };
  const rules = assembleRules([{ rule: 107, applyOrder: (_c, p) => p }, { rule: 505, spawnTile: () => null }, a, b]);
  const players = () => [P("a", 0, 0, { items: { I1: 1 } }), P("b", 2, 2)];
  const base = { day: 4, now: "x", settings: getSettings({}), catalog, tiles: grid, rng: () => 0 };
  const ctx0 = makeContext({ ...base, players: players(), creatures: [] });
  const board = createBoard({ n: 4, tiles: grid, catalog: ctx0.catalog, nextId: 1, players: players(), creatures: [], granted: [] });
  const joined = runNight(rules, board, { ctx: ctx0, base, info: { applied: [] } });
  const res = board.result();
  const held = (ref) => res.players.find((p) => p.ref === ref).items;
  check("grant is a night effect: rule 610's grants are in the joined list, tagged with the rule", joined.filter((e) => e.rule === 610).length === 3 && joined.every((e) => e.type === "grant"));
  check("rule 611 saw rule 610's grant in ctx.players[i].items: a holds 1 + 2 + 1 = 4, b holds 1", seen.players.find((p) => p.ref === "a").items.I1 === 4 && seen.players.find((p) => p.ref === "b").items.I1 === 1, J(seen.players.map((p) => p.items)));
  check("a once-grant is given once per player tonight: b's second 'pack' (rule 611) is skipped, a's first 'pack' is given; a plain grant is given every time",
    J(res.ops.filter((o) => o.op === "grant").map((o) => [o.player, o.count, o.once, o.rule])) === J([["a", 2, null, 610], ["b", 1, "pack", 610], ["a", 1, "pack", 610], ["b", 1, null, 611]]));
  check("the final holdings: a 4 (1 held + 2 + 1), b 2; the input players were not changed", held("a").I1 === 4 && held("b").I1 === 2 && players()[0].items.I1 === 1);
  const again = createBoard({ n: 5, tiles: grid, catalog: ctx0.catalog, nextId: 1, players: players(), creatures: [], granted: ["pack|b"] });
  again.apply([effects.grant("b", "I1", 3, { once: "pack" }), effects.grant("a", "I1", 3, { once: "pack" })]);
  check("a once-grant given on an earlier night (granted: ['pack|b']) is skipped for b and given to a", J(again.result().ops.map((o) => [o.player, o.count])) === J([["a", 3]]));
  const bad = (eff) => { try { createBoard({ n: 4, tiles: grid, catalog: ctx0.catalog, nextId: 1, players: players(), creatures: [] }).apply([eff]); return null; } catch (e) { return e.message; } };
  check("a grant to a player who is not in the game, or of an entry that is not an item, throws: refused, never dropped", /no player z/.test(bad(effects.grant("z", "I1"))) && /not an item entry/.test(bad(effects.grant("a", "C1"))) && /not an item entry/.test(bad(effects.grant("a", "I9"))));
}

// ---- 5. a structure removed at night (rule 701.5, capability structures) ------------------------------------------------------------------
console.log("remove at night: a later rule no longer sees the structure");
{
  const catalog = [{ id: "S1", kind: "structure", name: "Chest", attrs: { size: { w: 1, h: 1 } } }];
  let seen = null;
  const a = { rule: 610, night: (ctx) => ctx.structures.filter((s) => s.entry === "S1").map((s) => effects.remove({ structure: s.id })) };
  const b = { rule: 611, night: (ctx) => { seen = ctx; return []; } };
  const rules = assembleRules([{ rule: 107, applyOrder: (_c, p) => p }, { rule: 505, spawnTile: () => null }, a, b]);
  const structures = [{ id: 4, entry: "S1", x: 1, y: 1, z: 0, w: 1, h: 1 }, { id: 5, entry: "S1", x: 3, y: 3, z: 0, w: 1, h: 1 }];
  const base = { day: 4, now: "x", settings: getSettings({}), catalog, tiles: grid, rng: () => 0 };
  const ctx0 = makeContext({ ...base, players: [P("a", 0, 0)], creatures: [], structures });
  const board = createBoard({ n: 4, tiles: grid, catalog: ctx0.catalog, nextId: 1, players: [P("a", 0, 0)], creatures: [], structures });
  const joined = runNight(rules, board, { ctx: ctx0, base, info: { applied: [] } });
  const res = board.result();
  check("rule 611 saw the board without the structures rule 610 removed (ctx.structures is empty)", seen.structures.length === 0 && ctx0.structures.length === 2, J(seen.structures));
  check("the result has none left and one remove op per structure, in the order they were named, carrying the rule", res.structures.length === 0 && J(res.ops.map((o) => [o.op, o.structure, o.x, o.y])) === J([["remove", 4, 1, 1], ["remove", 5, 3, 3]]) && joined.every((e) => e.rule === 610));
  const same = applyBoard({ n: 4, effects: joined, tiles: grid, catalog: ctx0.catalog, nextId: 1, players: [P("a", 0, 0)], creatures: [], structures });
  check("applying the joined list once gives the same ops and structures as running the rules one at a time", J(same.ops) === J(res.ops) && J(same.structures) === J(res.structures));
}

// ---- 6. heal and place under at night (capabilities heal, structures) ---------------------------------------------------------------------
console.log("heal and place under at night: a later rule sees the hearts and the structure; the cap is hearts.start");
{
  const catalog = [{ id: "S1", kind: "structure", name: "Shade", attrs: { size: { w: 1, h: 1 } } }, { id: "C1", kind: "creature", name: "Blob", attrs: { temper: "hostile", hearts: 3 } }];
  let seen = null;
  const a = { rule: 610, night: () => [effects.heal("a", 2), effects.heal("b", 5), effects.heal("c", 1), effects.place("S1", t(0, 0), { under: true })] };
  const b = { rule: 611, night: (ctx) => { seen = ctx; return [effects.heal("a", 1)]; } };
  const rules = assembleRules([{ rule: 107, applyOrder: (_c, p) => p }, { rule: 505, spawnTile: () => null }, a, b]);
  const players = () => [P("a", 0, 0, { hearts: 1 }), P("b", 2, 2, { hearts: 1 }), P("c", 3, 3, { state: "dead", hearts: 0, deadDay: 2 })];
  const base = { day: 4, now: "x", settings: getSettings({ "hearts.start": 4 }), catalog, tiles: grid, rng: () => 0 };
  const ctx0 = makeContext({ ...base, players: players(), creatures: [] });
  const board = createBoard({ n: 4, tiles: grid, catalog: ctx0.catalog, nextId: 1, players: players(), creatures: [], maxHearts: 4 });
  const joined = runNight(rules, board, { ctx: ctx0, base, info: { applied: [] } });
  const res = board.result();
  check("rule 611 saw rule 610's heal in ctx.players[i].hearts (a: 1 + 2 = 3) and the Shade under a's piece in ctx.structures", seen.players.find((p) => p.ref === "a").hearts === 3 && seen.structures.length === 1 && seen.structures[0].x === 0 && seen.players.find((p) => p.ref === "a").x === 0, J(seen.players.map((p) => p.hearts)));
  check("heal stops at the max (hearts.start 4): a is 3 + 1 = 4, b is 1 + 5 capped to 4; c is dead and stays at 0 with no op; the ops say what really changed, tagged in order",
    J(res.ops.filter((o) => o.op === "heal").map((o) => [o.player, o.hearts, o.from, o.left])) === J([["a", 2, 1, 3], ["b", 3, 1, 4], ["a", 1, 3, 4]]) && res.players.find((p) => p.ref === "c").hearts === 0 && res.players.find((p) => p.ref === "c").state === "dead");
  check("the Shade is placed under the piece on its tile: one place op, the piece has not moved", res.ops.filter((o) => o.op === "place").length === 1 && res.players.find((p) => p.ref === "a").x === 0 && res.structures.length === 1);
  const same = applyBoard({ n: 4, effects: joined, tiles: grid, catalog: ctx0.catalog, nextId: 1, players: players(), creatures: [], maxHearts: 4 });
  check("applying the joined list once gives the same ops and players as running the rules one at a time", J(same.ops) === J(res.ops) && J(same.players) === J(res.players));
  const bitten = applyBoard({ n: 4, effects: [effects.bite({ player: "a" }, 1), effects.heal("a", 1)], tiles: grid, catalog, nextId: 1, players: [P("a", 0, 0, { hearts: 3 })], creatures: [] });
  check("without maxHearts the cap is 3: a bite then a heal ends at 3, and a heal at 3 is nothing", bitten.players[0].hearts === 3 && applyBoard({ n: 4, effects: [effects.heal("a", 1)], tiles: grid, catalog, nextId: 1, players: [P("a", 0, 0, { hearts: 3 })], creatures: [] }).ops.length === 0);
}

console.log("one rule that fails is skipped for the night, never the whole night (rule 107.6; Rickshaw night 8)");
{
  const catalog = [{ id: "C1", kind: "creature", name: "Blob", attrs: { temper: "hostile", hearts: 3 } }];
  const base = { day: 4, now: "x", settings: getSettings({}), catalog, tiles: grid, rng: () => 0 };
  const players = () => [P("a", 0, 0, { score: 5 }), P("b", 3, 3)];
  const creatures = () => [{ id: 1, entry: "C1", x: -2, y: 0, z: 0, hearts: 3, resting: false, restsNight: null }];
  let seen = null;
  const throws = { rule: 610, night: () => { throw new Error("the tripwire snapped"); } };
  // 615 steps the Blob, then asks for a Blob on an uncharted tile: the board refuses the second effect, so the first must not stay on the board either.
  const half = { rule: 615, night: () => [effects.step(1, t(-1, 0)), effects.appear("C1", t(40, 40))] };
  const refused = { rule: 620, night: () => [effects.eat(1, "I1")] };
  const logs = { rule: 625, night: () => [effects.log("A raincloud appears (625.1).")] };
  const spawns = { rule: 630, night: (ctx) => { seen = ctx; return [effects.appear("C1", t(2, 0)), effects.points("a", 2, "spawned")]; } };
  const mods = [{ rule: 107, applyOrder: (_c, p) => p }, { rule: 505, spawnTile: () => null }, throws, half, refused, logs, spawns];
  const rules = assembleRules(mods);
  const run = (skip) => {
    const ctx0 = makeContext({ ...base, players: players(), creatures: creatures() });
    const board = createBoard({ n: 4, tiles: grid, catalog: ctx0.catalog, nextId: 2, players: players(), creatures: creatures() });
    const out = runNight(rules, board, { ctx: ctx0, base, info: { applied: [] }, skip });
    return { out, res: board.result() };
  };
  let msg = ""; try { run(undefined); } catch (e) { msg = e.message; }
  check("without a skip handler (a game's own tests) the first failing rule still throws: refused, never dropped", /rule 610 \(night\) failed: the tripwire snapped/.test(msg), msg);
  const skips = [];
  const { out, res } = run((s) => skips.push(s));
  check("with one, each failing rule is reported with its stage, in rule order: 610's code threw, 615's effects the board refused, 620's effect the night refused",
    J(skips.map((s) => [s.rule, s.stage])) === J([[610, "code"], [615, "board"], [620, "refused"]]) && /tripwire snapped/.test(skips[0].message) && /appear: 40,40,0 is not charted/.test(skips[1].message) && /eat effect can't be used at night/.test(skips[2].message), J(skips));
  check("the rule after them still acts: 630's Blob appears and its points land", res.ops.some((o) => o.op === "appear" && o.x === 2) && res.ops.some((o) => o.op === "points" && o.player === "a" && o.delta === 2), J(res.ops));
  check("a skipped rule leaves NOTHING on the board: 615's first step (Blob to -1,0) was undone with the refused appear, and 630 saw the Blob where it started", res.creatures.find((c) => c.id === 1).x === -2 && !res.ops.some((o) => o.op === "step")
    && seen.creatures.find((c) => c.id === 1).x === -2 && seen.nextCreatureId === 2, J([res.ops, seen.creatures]));
  check("the log effect is allowed at night: an op with the rule's sentence, in the night's order", J(res.ops.filter((o) => o.op === "log")) === J([{ op: "log", text: "A raincloud appears (625.1).", rule: 625 }]));
  check("the returned list is only the effects of the rules that acted, tagged with their rule", J(out.map((e) => [e.rule, e.type])) === J([[625, "log"], [630, "appear"], [630, "points"]]), J(out));
  const atomic = createBoard({ n: 4, tiles: grid, catalog, nextId: 2, players: players(), creatures: creatures() });
  let threw = false; try { atomic.apply([effects.step(1, t(-1, 0)), effects.points("a", 3, "x"), effects.rise("a")]); } catch { threw = true; }
  check("board.apply is all or nothing: a list refused at its third effect leaves no step, no points and no op", threw && atomic.result().ops.length === 0 && atomic.result().creatures[0].x === -2 && atomic.result().players.find((p) => p.ref === "a").score === 5);
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
