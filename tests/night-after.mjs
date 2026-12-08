// A night rule can act after the higher-numbered night rules (rule 602.6; capability `night-after`). In plain node, no database: the `nightAfter` hook is the night hook run in a
// second pass, so every rule's `night` runs first (lowest rule number first), then every rule's `nightAfter` (lowest rule number first), each on the board the one before left.
// Run: node tests/night-after.mjs
import { assembleRules, effects, makeContext, makeTiles } from "../src/engine/hooks.js";
import { createBoard, runNight } from "../src/engine/board-night.js";
import { getSettings } from "../src/lib/settings.js";
import { islandCoords } from "../src/lib/geometry.js";
import { CAPABILITIES } from "../src/engine/capabilities/index.js";

let pass = 0, fail = 0;
const check = (name, ok, detail = "") => { if (ok) { pass++; console.log(`  ok    ${name}`); } else { fail++; console.log(`  FAIL  ${name}${detail ? "  -> " + detail : ""}`); } };
const J = JSON.stringify;
const grid = makeTiles(islandCoords(6, 6).map(([x, y]) => ({ x, y, z: 0 })));
const P = (ref, x, y, o = {}) => ({ ref, color: "teal", x, y, z: 0, hearts: 3, state: "living", deadDay: null, score: 0, ...o });
const catalog = [{ id: "C1", kind: "creature", name: "Blob", attrs: { temper: "hostile", hearts: 3 } }];
const base = { day: 4, now: "x", settings: getSettings({}), catalog, tiles: grid, rng: () => 0 };
const BASE = [{ rule: 107, applyOrder: (_c, p) => p }, { rule: 505, spawnTile: () => null }];

/** Runs the night on one player `a` with `hearts`; returns what the rules saw and the board's result. */
const night = (mods, { hearts = 2, skip } = {}) => {
  const rules = assembleRules([...BASE, ...mods]);
  const init = { players: [P("a", 0, 0, { hearts })], creatures: [] };
  const ctx0 = makeContext({ ...base, ...init });
  const board = createBoard({ n: 4, tiles: grid, catalog: ctx0.catalog, nextId: 1, ...init });
  const joined = runNight(rules, board, { ctx: ctx0, base, info: { applied: [] }, skip });
  return { joined, hearts: board.result().players.find((p) => p.ref === "a").hearts, rules };
};
const heartsOf = (ctx) => ctx.players.find((p) => p.ref === "a").hearts;

console.log("the registry");
check("night-after is a registered capability with the nightAfter hook (sequence, wired) and no storage", CAPABILITIES.some((c) => c.name === "night-after" && c.hooks.nightAfter?.mode === "sequence" && c.hooks.nightAfter.wired && c.storage === null));

console.log("order: a nightAfter rule acts after a higher-numbered night rule");
{
  const seen = {};
  // 601 heals (nightAfter), 602 bites (night). Without the new hook 601's heal could only run before 602's bite.
  const heal = { rule: 601, nightAfter: (ctx) => { seen.heal = heartsOf(ctx); return [effects.heal("a", 1)]; } };
  const bite = { rule: 602, night: (ctx) => { seen.bite = heartsOf(ctx); return [effects.bite({ player: "a" }, 1)]; } };
  const r = night([heal, bite]);
  check("the bite (602) saw 2 hearts, the heal (601, nightAfter) saw the bitten player's 1 heart", seen.bite === 2 && seen.heal === 1, J(seen));
  check("the player ends at 2: bitten to 1, then healed to 2", r.hearts === 2, String(r.hearts));
  check("the joined list has the bite first and the heal second, each tagged with its rule", r.joined.length === 2 && r.joined[0].type === "bite" && r.joined[0].rule === 602 && r.joined[1].type === "heal" && r.joined[1].rule === 601, J(r.joined));

  // The same heal in `night` still runs first, as 602.6 always said (nothing about existing rules changes).
  const early = night([{ rule: 601, night: (ctx) => { seen.early = heartsOf(ctx); return [effects.heal("a", 1)]; } }, bite]);
  check("a rule that heals in `night` still acts before the higher-numbered bite (it saw 2 hearts, healed first, ended at 2)", early.hearts === 2 && seen.early === 2 && early.joined[0].type === "heal");
}

console.log("nightAfter rules run in rule order, on the board the one before left");
{
  const order = [];
  const mk = (rule, hook) => ({ rule, [hook]: (ctx) => { order.push(`${rule}${hook === "night" ? "n" : "a"}:${heartsOf(ctx)}`); return [effects.heal("a", 1)]; } });
  const r = night([mk(630, "nightAfter"), mk(610, "nightAfter"), mk(620, "night"), mk(640, "night")], { hearts: 1 });
  check("night rules 620, 640 run first, then nightAfter rules 610, 630, and each sees the hearts the one before left", J(order) === J(["620n:1", "640n:2", "610a:3", "630a:3"]), J(order));
  check("the joined list is in that same order", J(r.joined.map((e) => e.rule)) === J([620, 640, 610, 630]), J(r.joined.map((e) => e.rule)));
}

console.log("a rule with both hooks runs both: night first, nightAfter in the second pass");
{
  const order = [];
  night([{ rule: 650, night: () => { order.push("650 night"); return []; }, nightAfter: () => { order.push("650 after"); return []; } }, { rule: 660, night: () => { order.push("660 night"); return []; } }]);
  check("650 night, 660 night, 650 after", J(order) === J(["650 night", "660 night", "650 after"]), J(order));
}

console.log("a nightAfter rule is held to the night's rules");
{
  const skipped = [];
  const skip = (s) => skipped.push(s);
  const r = night([
    { rule: 601, nightAfter: () => { throw new Error("boom"); } },
    { rule: 602, nightAfter: () => [{ type: "champion", player: "a" }] },
    { rule: 603, nightAfter: () => [effects.heal("a", 1)] },
  ], { skip });
  check("a nightAfter that throws is skipped (stage code) and the rest run", skipped.some((s) => s.rule === 601 && s.stage === "code" && s.hook === "nightAfter") && r.hearts === 3, J([skipped, r.hearts]));
  check("a nightAfter that returns an effect the night does not take (champion) is refused, not dropped (stage refused)", skipped.some((s) => s.rule === 602 && s.stage === "refused" && /champion/.test(s.message)), J(skipped));
  let threw = null;
  try { night([{ rule: 602, nightAfter: () => [{ type: "champion", player: "a" }] }]); } catch (e) { threw = e; }
  check("without `skip` the first failure throws, as it does for night", !!threw);
}

console.log("a game whose only night rule is a nightAfter one still has a night");
check("hasNight() is true for a night handler, true for a nightAfter handler alone (the host runs the night's board only when it is), false for neither",
  assembleRules([...BASE, { rule: 602, night: () => [] }]).hasNight() && assembleRules([...BASE, { rule: 601, nightAfter: () => [] }]).hasNight() && !assembleRules(BASE).hasNight());

console.log("a game with no nightAfter rule is unchanged");
{
  const r = night([{ rule: 602, night: () => [effects.bite({ player: "a" }, 1)] }]);
  check("only the night rule runs: one bite, 1 heart left", r.joined.length === 1 && r.hearts === 1);
  check("assembleRules accepts a nightAfter handler and lists it as an implementer", assembleRules([...BASE, { rule: 601, nightAfter: () => [] }]).implementers("nightAfter").join() === "601");
  let msg = "";
  try { assembleRules([...BASE, { rule: 601, nightAfter: "not a function" }]); } catch (e) { msg = String(e.message ?? e); }
  check("a nightAfter that is not a function is refused when the rules are assembled", /nightAfter must be a function/.test(msg), msg);
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
