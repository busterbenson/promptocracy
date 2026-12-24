// A rule ends the game as the night closes, after the night decides the Era (capability game-end; rule 404; Rickshaw 404.5 Title defended, 404.6 Back to back,
// 404.7: P123, P134, P140; migration 0044). The engine pieces in plain node, then a real `wrangler dev` on a LOCAL D1 with the fixture game `titled` (the
// paynight rules, its 508 Windfall giving +5 to the living player with the most points, and a 404 whose nightEnd ends the game when the Champion as the night
// began wins the Era again). The YES path (Title defended: over that night, with its name, day and winner, the Era recorded, no next Era, no next day, play
// stopped) and the NO paths (the first Era won, a quiet night, a new Champion) are both run, and a rerun writes nothing twice.
// Run: node tests/night-end.mjs. Nothing here touches Cloudflare.
import { readFileSync } from "node:fs";
import { client, createGame, d1, freePort, join, migrate, newState, startPlaying, startRulesStub, startServer } from "./lib.mjs";
import { HOOKS, assembleRules, effects, makeContext, validateEffect } from "../src/engine/hooks.js";
import { endingText } from "../src/lib/ending.js";
import { checkModuleEffects } from "../src/engine/effects-check.js";

let pass = 0, fail = 0;
const check = (name, ok, detail = "") => { if (ok) { pass++; console.log(`  ok    ${name}`); } else { fail++; console.log(`  FAIL  ${name}${detail ? "  -> " + detail : ""}`); } };
const J = JSON.stringify;
const ROOT = new URL("..", import.meta.url).pathname;

console.log("the engine: the nightEnd hook and the endGame effect");
{
  const mod = (rule, hooks) => ({ rule, ...hooks });
  const base = [mod(107, { applyOrder: (_c, p) => p }), mod(505, { spawnTile: () => null })];
  const ctx = makeContext({ settings: {} });
  const info = { won: { era: 2, name: null, winner: "a", reason: "r" }, champion: "a", eras: [{ era: 1, name: null, champion: "a", day: 3 }, { era: 2, name: null, champion: "a", day: 6 }] };
  check("nightEnd is a hook a rule may implement (sequence: every rule that has it is asked, in rule order)", HOOKS.nightEnd?.mode === "sequence", J(HOOKS.nightEnd));
  check("endGame validates; a missing or built-in name, a bad player or no reason is refused",
    validateEffect(effects.endGame("Title defended", "a", "r")) === null && validateEffect(effects.endGame("Back to back", null, "r")) === null
    && [effects.endGame("", "a", "r"), effects.endGame("paradox", "a", "r"), effects.endGame("x".repeat(41), "a", "r"), effects.endGame(" Padded", "a", "r"), { type: "endGame", name: "N", player: 3, reason: "r" }, effects.endGame("N", "a", "")]
      .every((e) => validateEffect(e) !== null));
  const none = assembleRules(base);
  check("a game with no nightEnd rule: nothing ends, and nobody implements it", none.nightEnd(ctx, info) === null && none.implementers("nightEnd").length === 0);
  const two = assembleRules([...base, mod(404, { nightEnd: (_c, i) => (i.won ? [effects.endGame("Title defended", i.won.winner, "r404")] : []) }), mod(405, { nightEnd: () => [effects.endGame("Other", null, "r405")] })]);
  const got = two.nightEnd(ctx, info);
  check("the lowest rule number that gives an ending decides, tagged with its rule", got?.name === "Title defended" && got.player === "a" && got.rule === 404, J(got));
  check("when the lower rule gives none, the next one's is taken", two.nightEnd(ctx, { ...info, won: null })?.rule === 405);
  const seen = [];
  assembleRules([...base, mod(404, { nightEnd: (_c, i) => { seen.push(i); try { i.eras.push(1); } catch { seen.push("frozen"); } return null; } })]).nightEnd(ctx, info);
  check("the rule is told won, champion and eras, read-only (null is nothing)", seen[0]?.champion === "a" && seen[0]?.won?.winner === "a" && seen[0]?.eras?.length === 2 && seen[1] === "frozen", J(seen));
  const err = (hooks) => { try { assembleRules([...base, mod(404, hooks)]).nightEnd(ctx, info); return ""; } catch (e) { return `${e.name}: ${e.message}`; } };
  check("nightEnd takes only endGame, at most one: anything else is the rule's error, never dropped",
    /can't be returned by nightEnd/.test(err({ nightEnd: () => [effects.points("a", 5, "r")] })) && /at most one/.test(err({ nightEnd: () => [effects.endGame("A", null, "r"), effects.endGame("B", null, "r")] }))
    && /RuleError/.test(err({ nightEnd: () => { throw new Error("boom"); } })), err({ nightEnd: () => [effects.points("a", 5, "r")] }));
  const other = (hook, call) => { try { call(assembleRules([...base, mod(404, { [hook]: () => [effects.endGame("A", null, "r")] })])); return ""; } catch (e) { return e.message; } };
  check("no other hook can end the game this way: night and dayEnd refuse endGame",
    /endGame/.test(other("night", (r) => r.night(ctx, { applied: [] }))) && /endGame/.test(other("dayEnd", (r) => r.dayEnd(ctx, { before: {}, given: [], enacted: [] }))),
    other("night", (r) => r.night(ctx, { applied: [] })));
  const built = (nightEnd) => checkModuleEffects([{ rule: 404, nightEnd }]);
  const good = built((_c, i) => (i.won && i.champion === i.won.winner ? [effects.endGame("Title defended", i.won.winner, "r")] : []));
  const badBuild = built((_c, i) => (i.won ? [effects.points(i.won.winner, 5, "r")] : []));
  const badName = built((_c, i) => (i.won ? [effects.endGame("", i.won.winner, "r")] : []));
  check("the build checks a nightEnd's effects (rule 107.4): a good one passes, a wrong effect or a bad endGame is a problem naming the rule",
    good.problems.length === 0 && good.calls > 0 && /rule 404 nightEnd: the points effect can't be returned by nightEnd/.test(badBuild.problems.join()) && /rule 404 nightEnd: endGame needs/.test(badName.problems.join()),
    J([good, badBuild.problems, badName.problems]));
  check("History's last line for a named ending", endingText(null, "Ana", "Title defended") === "The game ended: Title defended. Ana wins." && endingText(null, null, "Back to back") === "The game ended: Back to back.");
}

const SRV_PORT = await freePort();
let srv = null, stub = null;
const state = newState();
try {
  migrate(state);
  stub = await startRulesStub(await freePort(), { "/busterbenson/titled/main/RULES.md": readFileSync(ROOT + "tests/fixtures/games/titled/RULES.md", "utf8") });
  const g = await createGame(state, { slug: "titled", name: "Titled", max: 6, rulesBase: stub.base, repo: "busterbenson/titled" });
  d1(state, "CREATE TABLE IF NOT EXISTS dev_controls (key TEXT PRIMARY KEY, value TEXT)");
  const dev = (k, v) => d1(state, `INSERT INTO dev_controls (key, value) VALUES ('${k}', '${v}') ON CONFLICT (key) DO UPDATE SET value = excluded.value`);
  dev("clock", "2026-11-10T19:00:00.000Z");
  srv = await startServer(state, SRV_PORT, ["DEV_MODE=1", `SITE_URL=http://localhost:${SRV_PORT}`, `RULES_BASE_URL=${stub.base}`, "RNG_SEED=7"]);
  const A = srv.base;
  const names = ["Ana", "Bo", "Cy"];
  const gid = d1(state, "SELECT id FROM games WHERE slug = 'titled'")[0].id;
  for (let i = 0; i < 3; i++) await join(A, "titled", g.code, { email: `${names[i].toLowerCase()}@example.com`, name: names[i], color: ["teal", "cobalt", "jade"][i] });
  const id = Object.fromEntries(names.map((n) => [n, d1(state, `SELECT id FROM players WHERE game_id = '${gid}' AND display_name = '${n}'`)[0].id]));
  const cron = async () => { const u = `${A}/__scheduled?cron=*/5+*+*+*+*`; const r = await fetch(u, { signal: AbortSignal.timeout(30000) }).catch(() => fetch(u, { signal: AbortSignal.timeout(30000) })); await r.text(); return r.status; };
  const plus = (iso, min) => new Date(Date.parse(iso) + min * 60_000).toISOString();
  const day = (n) => d1(state, `SELECT * FROM days WHERE game_id = '${gid}' AND n = ${n}`)[0];
  const game = () => d1(state, `SELECT status, day, phase, ended_day, ending, ending_name, ending_player_id FROM games WHERE id = '${gid}'`)[0];
  const eras = () => d1(state, `SELECT n, started_day, ended_day, champion_id FROM eras WHERE game_id = '${gid}' ORDER BY n`);
  const ended = () => d1(state, `SELECT text, day, player_id, args FROM events WHERE game_id = '${gid}' AND kind = 'ended'`);
  const midnight = async () => { const d = day(game().day); dev("clock", plus(d.ends_at, 1)); await cron(); return day(d.n); };
  const scoresTo = (o) => d1(state, names.map((n) => `UPDATE players SET score = ${o[n] ?? 0} WHERE id = '${id[n]}'`).join("; "));

  startPlaying(state, "titled");
  d1(state, `INSERT OR IGNORE INTO eras (game_id, n, started_day) VALUES ('${gid}', 1, 1)`);
  d1(state, `UPDATE days SET ends_at = '${plus("2026-11-10T19:00:00.000Z", 30)}' WHERE game_id = '${gid}' AND n = 1`);
  await client(A).get("/titled/api/day");
  await midnight();
  check("(day 1 ends; day 2 is open)", game().day === 2 && day(1).status === "done", J([game(), day(1)]));

  console.log("NO: the first Era won (nobody was Champion when the night began)");
  {
    const n = game().day;
    scoresTo({ Ana: 96 });
    await midnight();
    const e = eras();
    check("Ana wins Era 1 (96 + the windfall's 5) and becomes Champion; the game goes on: Era 2 and the next day open", e[0].ended_day === n && e[0].champion_id === id.Ana && e[1]?.n === 2 && game().status === "playing" && game().day === n + 1 && ended().length === 0,
      J([e, game(), ended()]));
  }

  console.log("NO: a night that wins no Era (the Champion is there, but nobody wins)");
  {
    const n = game().day;
    scoresTo({ Ana: 10 });
    await midnight();
    check("no Era ends, the game goes on, the next day opens", eras().length === 2 && eras()[1].ended_day === null && game().status === "playing" && game().day === n + 1 && ended().length === 0, J([eras(), game()]));
  }

  console.log("NO: a new player wins the Era (Ana was Champion, Bo wins)");
  {
    const n = game().day;
    scoresTo({ Bo: 96 });
    await midnight();
    const e = eras();
    check("Bo wins Era 2 and becomes Champion; the game goes on: Era 3 and the next day open", e[1].ended_day === n && e[1].champion_id === id.Bo && e[2]?.n === 3 && game().status === "playing" && game().day === n + 1 && ended().length === 0,
      J([e, game(), ended()]));
  }

  console.log("a nightEnd rule that fails ends nothing: held before the deploy deadline, skipped with a History line after it (rule 107.6)");
  {
    const n = game().day;
    d1(state, `UPDATE eras SET name = 'Boom' WHERE game_id = '${gid}' AND n = 3`);   // the fixture's 404 throws for an Era named Boom
    scoresTo({ Cy: 96 });
    await midnight();
    check("before the deadline the night stays open and is retried: no Era ends, the game plays on, no next day", day(n).status !== "done" && eras()[2].ended_day === null && game().status === "playing" && !day(n + 1),
      J([day(n).status, eras()[2], game()]));
    dev("clock", plus(day(n).deadline_at || plus(day(n).ends_at, 180), 61));   // past DEPLOY_GRACE_MINUTES (60) after the 3:00 am deadline
    await cron();
    const skipped = d1(state, `SELECT text FROM events WHERE game_id = '${gid}' AND day = ${n} AND kind = 'rule_skipped'`);
    check("past it the rule is skipped with its line and the night closes without an ending: Cy wins Era 3, Era 4 and the next day open",
      skipped.length === 1 && /^Rule 404 didn't act tonight/.test(skipped[0].text) && eras()[2].ended_day === n && eras()[2].champion_id === id.Cy && eras()[3]?.n === 4 && game().status === "playing" && !!day(n + 1) && ended().length === 0,
      J([skipped, eras(), game(), day(n).status]));
  }

  console.log("YES: the Champion as the night began wins the Era again (404.5 Title defended)");
  let n = 0;
  {
    n = game().day;
    scoresTo({ Cy: 96 });
    await midnight();
    const e = eras(), gm = game(), end = ended();
    check("the night's Era is recorded first: Era 4 ended tonight, Cy its Champion", e[3].ended_day === n && e[3].champion_id === id.Cy, J(e));
    check("the game is over that night: the ending's name, the day and the winner recorded", gm.status === "over" && gm.ended_day === n && gm.ending === null && gm.ending_name === "Title defended" && gm.ending_player_id === id.Cy, J(gm));
    check("play stops (404.1): no next Era opens and no next day", e.length === 4 && !day(n + 1) && gm.day === n, J([e, day(n + 1)]));
    check("History's last line names the ending and the winner, with the rule that gave it", end.length === 1 && end[0].text === "The game ended: Title defended. Cy wins." && end[0].day === n && end[0].player_id === id.Cy && JSON.parse(end[0].args).rule === 404 && JSON.parse(end[0].args).name === "Title defended",
      J(end));
    const last = d1(state, `SELECT kind FROM events WHERE game_id = '${gid}' AND day = ${n} AND night_seq IS NOT NULL ORDER BY night_seq DESC LIMIT 2`).map((r) => r.kind);
    check("it is told after the Era's end", J(last) === J(["ended", "era_ended"]), J(last));
    const r = await client(A).get("/titled/api/day");
    check("the day API says the game is over, with the ending's name (the board shows Game over)", r.data?.status === "over" && r.data?.ending === "Title defended", J([r.status, r.data?.status, r.data?.ending]));
  }

  console.log("a rerun, and later midnights, change nothing");
  {
    const before = J([game(), eras(), ended(), d1(state, `SELECT COUNT(*) AS c FROM events WHERE game_id = '${gid}'`)[0].c]);
    await cron();
    dev("clock", plus(day(n).ends_at, 60 * 24));
    await cron();
    check("no second ending, no Era, no day, no line", J([game(), eras(), ended(), d1(state, `SELECT COUNT(*) AS c FROM events WHERE game_id = '${gid}'`)[0].c]) === before, before);
  }
} catch (e) {
  fail++; console.log("  FAIL  harness:", e?.stack || e);
  if (srv) console.log(srv.log().slice(-3000));
} finally {
  if (srv) await srv.stop();
  if (stub) await stub.stop();
}
console.log(`${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
