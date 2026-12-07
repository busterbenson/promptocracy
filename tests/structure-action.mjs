// A player acts on a structure next to them without moving (capability `structure-action`, no migration; rule 701.5; Rickshaw 530, the Era Dice). Two parts. 1: the engine in plain node (default deny,
// answers, refusals, verbs, the action kind). 2: a real `wrangler dev` on a throwaway LOCAL D1 with the fixture game `chested` (its rule 709, a TEST FIXTURE: next to a Treasure Chest a player can "open" it, which
// removes it and gives 2 Gold coins; "shake" is always refused) and `hunted` (no rule for it: the default-deny control). Structures are put on the board with direct INSERTs. Run: node tests/structure-action.mjs
import { readFileSync } from "node:fs";
import { ACTION_KINDS, HOOKS, RuleError, assembleRules, makeContext, makeTiles, refuse } from "../src/engine/hooks.js";
import { checkModuleEffects } from "../src/engine/effects-check.js";
import { getSettings } from "../src/lib/settings.js";
import { islandCoords } from "../src/lib/geometry.js";
import { ROOT, client, createGame, d1, freePort, join, migrate, newState, startRulesStub, startServer } from "./lib.mjs";

let pass = 0, fail = 0;
const check = (name, ok, detail = "") => { if (ok) { pass++; console.log(`  ok    ${name}`); } else { fail++; console.log(`  FAIL  ${name}${detail ? "  -> " + detail : ""}`); } };
const J = JSON.stringify;

console.log("the engine");
{
  const grid = makeTiles(islandCoords(8, 8).map(([x, y]) => ({ x, y, z: 0 })));
  const ctx = makeContext({ day: 2, now: "x", settings: getSettings({}), catalog: [], tiles: grid, rng: () => 0, players: [{ ref: "a", color: "teal", x: 0, y: 0, z: 0 }], creatures: [], structures: [{ id: 7, entry: "S1", x: 1, y: 0, z: 0, w: 1, h: 1 }] });
  const A = { ref: "a" };
  const order = { rule: 107, applyOrder: (_c, p) => p }, spawn = { rule: 505, spawnTile: () => null };
  const m = (rule, hooks) => ({ rule, ...hooks });
  const ask = (mods, structure = 7, verb = "roll") => assembleRules([order, spawn, ...mods]).structureAction(ctx, A, structure, verb);
  check("structure_action is an action kind; structureAction is a wired veto hook and structureVerbs a wired sequence hook", ACTION_KINDS.includes("structure_action") && HOOKS.structureAction.mode === "veto" && HOOKS.structureAction.wired === true && HOOKS.structureVerbs.mode === "sequence" && HOOKS.structureVerbs.wired === true);
  const none = ask([]);
  check("no module for it: a refusal, 'The game's rules have no acting on structures.' (409, rule 0): default deny", none.error === "The game's rules have no acting on structures." && none.status === 409 && none.rule === 0, J(none));
  const silent = ask([m(709, { structureAction: () => undefined })]);
  check("a module that only says undefined is a refusal too ('No rule lets you do that to it.'); null allows and names the rule", silent.error === "No rule lets you do that to it." && silent.status === 409 && ask([m(709, { structureAction: () => null })]).rule === 709);
  const wins = ask([m(709, { structureAction: () => null }), m(710, { structureAction: () => refuse("not now", 403) })]);
  check("a refusal wins over an earlier allow and keeps its rule and status", wins.error === "not now" && wins.status === 403 && wins.rule === 710, J(wins));
  const bad = (r) => { try { ask([m(709, { structureAction: () => r })]); return null; } catch (e) { return e; } };
  check("a bad answer (a number, {status} with no error) is a RuleError naming the rule", [5, { status: 409 }, true].every((r) => bad(r) instanceof RuleError && bad(r).rule === 709));
  check("the engine adds only that the structure is on the board (409 for id 99, no rule asked)", (() => { let called = false; const r = ask([m(709, { structureAction: () => { called = true; return null; } })], 99); return r.error === "That structure isn't on the board." && r.status === 409 && !called; })());
  check("the verb must be one to thirty lower-case letters and spaces: 'Roll', 'roll!', '', 'a'.repeat(31), a number are refused 400 before any rule", ["Roll", "roll!", "", "a".repeat(31), 5, " roll", "roll  it"].every((v) => { const r = ask([m(709, { structureAction: () => null })], 7, v); return r.status === 400 && !r.ok; }) && ask([m(709, { structureAction: () => null })], 7, "pull the lever").ok === true);
  check("the rule is passed the actor, the structure (an entry of ctx.structures) and the verb", (() => { let got; ask([m(709, { structureAction: (c, a, s, v) => { got = [a.ref, s.id, s.x, v]; return null; } })]); return J(got) === J(["a", 7, 1, "roll"]); })());
  const verbs = (mods) => assembleRules([order, spawn, ...mods]).structureVerbs(ctx, 7);
  check("structureVerbs: none = []; lists join in rule order without repeats; undefined and null say nothing; an unknown structure is []", J(verbs([])) === "[]"
    && J(verbs([m(709, { structureVerbs: () => ["roll", "open"] }), m(710, { structureVerbs: () => ["open", "shake"] }), m(711, { structureVerbs: () => undefined }), m(712, { structureVerbs: () => null })])) === J(["roll", "open", "shake"])
    && J(assembleRules([order, spawn, m(709, { structureVerbs: () => ["roll"] })]).structureVerbs(ctx, 99)) === "[]");
  check("structureVerbs: a bad list (a string, a bad verb) is a RuleError naming the rule", ["roll", ["Roll"], [5]].every((r) => { try { verbs([m(709, { structureVerbs: () => r })]); return false; } catch (e) { return e instanceof RuleError && e.rule === 709; } }));
  check("actionAllowed is asked with { kind: 'structure_action', structure, verb } like any action (a veto there refuses it)", (() => {
    const r = assembleRules([order, spawn, m(710, { actionAllowed: (_c, _a, act) => (act.kind === "structure_action" ? refuse("no (" + act.verb + ")", 409) : null) })]).actionAllowed(ctx, A, { kind: "structure_action", structure: 7, verb: "roll" });
    return r?.error === "no (roll)" && r.rule === 710;
  })());
}

console.log("the proposal check");
{
  const catalog = [{ id: "S1", kind: "structure", name: "Dice", madeBy: "W26", attrs: { size: { w: 1, h: 1 } } }];
  const bad = { rule: 530, structureVerbs: () => ["roll", "poke"], afterAction: (_c, _a, act) => (act.kind === "structure_action" && act.verb === "poke" ? [{ type: "grant", player: "p1", entry: "I9", count: -3 }] : []) };
  const r = checkModuleEffects([bad], { catalog });
  check("a malformed effect returned only after a structure action (a verb the rule offers on a structure of the catalog) is caught before deployment", r.problems.length >= 1 && r.problems.every((q) => /^rule 530 afterAction: grant needs/.test(q)), J(r.problems).slice(0, 300));
  const fine = checkModuleEffects([{ rule: 530, structureVerbs: () => ["roll"], afterAction: () => [] }], { catalog });
  check("and a rule that returns nothing there is not a problem; with no structure in the catalog nothing is asked", fine.problems.length === 0 && checkModuleEffects([bad], { catalog: [] }).problems.length === 0);
}

console.log("the Worker");
const state = newState();
let srv, stub;
try {
  migrate(state);
  stub = await startRulesStub(await freePort(), {
    "/busterbenson/chested/main/RULES.md": readFileSync(ROOT + "/tests/fixtures/games/chested/RULES.md", "utf8"),
    "/busterbenson/hunted/main/RULES.md": readFileSync(ROOT + "/tests/fixtures/games/hunted/RULES.md", "utf8"),
  });
  const g = await createGame(state, { slug: "chested", name: "Chested", max: 6, rulesBase: stub.base, repo: "busterbenson/chested" });
  const h = await createGame(state, { slug: "hunted", name: "Hunted", max: 6, rulesBase: stub.base, repo: "busterbenson/hunted" });
  d1(state, "CREATE TABLE IF NOT EXISTS dev_controls (key TEXT PRIMARY KEY, value TEXT)");
  d1(state, `INSERT INTO dev_controls (key, value) VALUES ('clock', '2026-03-08T19:00:00.000Z') ON CONFLICT (key) DO UPDATE SET value = excluded.value`);
  srv = await startServer(state, await freePort(), ["DEV_MODE=1", "SITE_URL=http://chested.test", `RULES_BASE_URL=${stub.base}`, "RNG_SEED=structure-action-test"]);
  const A = srv.base;
  const gid = d1(state, "SELECT id FROM games WHERE slug = 'chested'")[0].id, hid = d1(state, "SELECT id FROM games WHERE slug = 'hunted'")[0].id;
  const ana = await join(A, "chested", g.code, { email: "ana@example.com", name: "Ana", color: "teal" });
  const bo = await join(A, "chested", g.code, { email: "bo@example.com", name: "Bo", color: "cobalt" });
  const cy = await join(A, "chested", g.code, { email: "cy@example.com", name: "Cy", color: "jade" });
  const dee = await join(A, "chested", g.code, { email: "dee@example.com", name: "Dee", color: "vermilion" });
  const hal = await join(A, "hunted", h.code, { email: "hal@example.com", name: "Hal", color: "teal" });
  await join(A, "hunted", h.code, { email: "ivy@example.com", name: "Ivy", color: "cobalt" });
  for (const [id, n] of [[gid, 4], [hid, 2]]) d1(state, [
    `UPDATE games SET status = 'playing', day = 3, phase = 'open' WHERE id = '${id}'`,
    `INSERT INTO days (game_id, n, starts_at, ends_at, status, electorate) VALUES ('${id}', 3, '2026-03-08T08:00:00.000Z', '2026-03-09T08:00:00.000Z', 'open', ${n})`,
  ].join("; "));
  const put = (n, x, y) => d1(state, `UPDATE players SET x = ${x}, y = ${y}, z = 0 WHERE game_id = '${gid}' AND display_name = '${n}'`);
  const at = (n) => d1(state, `SELECT x, y FROM players WHERE game_id = '${gid}' AND display_name = '${n}'`)[0];
  const coins = (n) => d1(state, `SELECT COALESCE(SUM(count), 0) AS n FROM player_items WHERE game_id = '${gid}' AND player_id = (SELECT id FROM players WHERE game_id = '${gid}' AND display_name = '${n}') AND entry_id = 'I3'`)[0].n;
  const rows = () => d1(state, `SELECT id, entry_id, x, y, gone_day FROM structures WHERE game_id = '${gid}' ORDER BY id`);
  const lines = () => d1(state, `SELECT text, day, phase, template, args, player_id FROM events WHERE game_id = '${gid}' AND kind = 'structure_acted' ORDER BY id`);
  const act = (c, structure, verb, slug = "chested") => c.post(`/${slug}/api/act-on-structure`, { structure, verb });
  const youOf = async (c, slug = "chested") => (await c.get(`/${slug}/api/day`)).data.you;
  const tiles = new Set(d1(state, `SELECT x, y FROM tiles WHERE game_id = '${gid}' AND z = 0`).map((t) => t.x + "," + t.y));
  const run = (y) => { for (let x0 = -6; x0 <= 6; x0++) if ([0, 1, 2, 3, 4].every((d) => tiles.has(`${x0 + d},${y}`))) return x0; return null; };
  const ys = [...new Set([...tiles].map((k) => Number(k.split(",")[1])))].filter((y) => run(y) !== null).slice(0, 2);
  check("the board has two rows of five charted tiles to lay the scene on", ys.length === 2, J([...tiles]));
  const [y1, y2] = ys, x1 = run(y1), x2 = run(y2);
  // Row 1: Ana beside chest 1 (at x1+1), Bo two tiles from it. Row 2: Cy and Dee both beside chest 2 (at x2+2).
  d1(state, [`INSERT INTO structures (game_id, entry_id, x, y, z, w, h, placed_day) VALUES ('${gid}', 'S1', ${x1 + 1}, ${y1}, 0, 1, 1, 1)`, `INSERT INTO structures (game_id, entry_id, x, y, z, w, h, placed_day) VALUES ('${gid}', 'S1', ${x2 + 2}, ${y2}, 0, 1, 1, 1)`].join("; "));
  put("Ana", x1, y1); put("Bo", x1 + 3, y1); put("Cy", x2 + 1, y2); put("Dee", x2 + 3, y2);
  const [c1, c2] = rows().map((r) => r.id);

  console.log("what the day offers");
  const ay = (await youOf(ana)).structure_action, by = (await youOf(bo)).structure_action;
  check("Ana (next to chest 1) is offered open and polish (allowed, rule 709) and shake (refused with its reason)", J(ay[c1]?.map((c) => [c.verb, c.allowed, c.rule])) === J([["open", true, 709], ["shake", false, 709], ["polish", true, 709]]) && /stays shut/.test(ay[c1][1].reason ?? ""), J(ay));
  check("Bo (two tiles away) is offered open too, refused with 'You need to be next to the chest'", by[c1]?.[0].verb === "open" && by[c1][0].allowed === false && /next to the chest/.test(by[c1][0].reason), J(by));
  const vis = (await client(A).get("/chested/api/day")).data.you;
  check("a signed-out visitor has no you block, and the game with no rule for it answers null (default deny)", (vis === null || vis === undefined) && (await youOf(hal, "hunted")).structure_action === null, J([vis, (await youOf(hal, "hunted")).structure_action]));

  console.log("refusals write nothing");
  const refused = [await act(bo, c1, "open"), await act(ana, c1, "shake"), await act(ana, c1, "kick"), await act(ana, 99999, "open"), await act(ana, c1, "Open!"), await act(client(A), c1, "open"), await act(ana, "x", "open"), await act(hal, c1, "open", "hunted")];
  check("Bo too far 409, a shake 409, an unknown verb 409, an unknown structure 409, a bad verb 400, signed out 401, a bad id 400, the game with no rule 409",
    J(refused.map((r) => r.status)) === J([409, 409, 409, 409, 400, 401, 400, 409]), J(refused.map((r) => [r.status, r.data?.error])));
  check("no History line, no coins, the chest still on the board", lines().length === 0 && coins("Ana") === 0 && rows().find((r) => r.id === c1).gone_day === null);
  check("the default-deny answer for a game with no rule names it", refused[7].data.error === "The game's rules have no acting on structures.", J(refused[7].data));

  console.log("an action");
  const ok = await act(ana, c1, "open");
  check("Ana opens chest 1: 200, she holds 2 Gold coins, the chest is gone (gone_day 3) and the other is not", ok.status === 200 && coins("Ana") === 2 && J(rows().map((r) => r.gone_day)) === J([3, null]), J([ok.status, ok.data, rows()]));
  const l = lines();
  check("History has one public line, '<name> (<Color>) chose to open the Treasure Chest.', a day line with its args and Ana as its player", l.length === 1 && /^Ana \(\w+\) chose to open the Treasure Chest\.$/.test(l[0].text) && l[0].day === 3 && l[0].phase === "day" && l[0].template === "structureActed" && J(JSON.parse(l[0].args)) === J({ by: l[0].player_id, structure: c1, entry: "S1", verb: "open" }), J(l));
  check("it cost no move: Ana stands where she did and can still move", at("Ana").x === x1 && (await youOf(ana)).moved === false);
  const again = await act(ana, c1, "open");
  check("the chest is gone, so a second open is refused 409 and writes nothing", again.status === 409 && lines().length === 1 && coins("Ana") === 2, J(again.data));

  console.log("two players reach one chest at the same moment");
  const [r1, r2] = await Promise.all([act(cy, c2, "open"), act(dee, c2, "open")]);
  check("exactly one lands (200), the other is refused (409 or the chest gone), one line, 2 coins in total", [r1, r2].filter((r) => r.status === 200).length === 1 && [r1, r2].every((r) => r.status === 200 || r.status === 409) && lines().length === 2 && coins("Cy") + coins("Dee") === 2 && rows().find((r) => r.id === c2).gone_day === 3, J([r1.status, r2.status, coins("Cy"), coins("Dee"), lines().length]));

  console.log("a structure that stays: one tap is one action");
  d1(state, `INSERT INTO structures (game_id, entry_id, x, y, z, w, h, placed_day) VALUES ('${gid}', 'S1', ${x1 + 4}, ${y1}, 0, 1, 1, 1)`);
  const c3 = rows().at(-1).id; put("Bo", x1 + 3, y1);
  const [p1, p2] = await Promise.all([act(bo, c3, "polish"), act(bo, c3, "polish")]);
  const landed = [p1, p2].filter((r) => r.status === 200).length;
  check("Bo polishes the chest twice at the same moment (a double tap): each request either lands (200: 1 coin, 1 History line) or is refused 409 as stale, never half: coins and lines both equal the number that landed, and the chest stays (the local server may run the two one after the other, so both can land; the guard is what stops a stale one)",
    landed >= 1 && [p1, p2].every((r) => r.status === 200 || r.status === 409) && coins("Bo") === landed && lines().length === 2 + landed && rows().find((r) => r.id === c3).gone_day === null, J([p1.status, p2.status, coins("Bo"), lines().length]));
  const p3 = await act(bo, c3, "polish");
  check("a polish after those landed is a new action: 200, one more coin, one more line, the chest still stays (the guard counts what he did, it does not cap it)", p3.status === 200 && coins("Bo") === landed + 1 && lines().length === 3 + landed && rows().find((r) => r.id === c3).gone_day === null, J([p3.status, p3.data, coins("Bo")]));

  console.log("the day's gate");
  const ended = await bo.post("/chested/api/end-turn", {});
  const late = await act(bo, c3, "open");
  check("a player who has ended their turn is refused (the day's gate), and nothing is written", ended.status === 200 && late.status >= 400 && late.status < 500 && lines().length === 3 + landed && coins("Bo") === landed + 1, J([ended.status, late.status, late.data]));
} catch (e) {
  fail++;
  console.log("  FAIL  harness error:", e?.stack || e);
  if (srv) console.log(srv.log().slice(-2500));
} finally {
  await srv?.stop();
  await stub?.stop();
}
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
