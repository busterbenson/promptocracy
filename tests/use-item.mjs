// Using up an item and taking one away (rule 704.1; capability `item-use`, W21, no migration): a real `wrangler dev` on a throwaway LOCAL D1 with two fixture games. `striking` has the fixture rule 710
// (a TEST FIXTURE, not a rule of any real game): from the day after a player got a Pebble they can use it up to get 1 to 5 Flowers, and a Pebble not used by the 5th day after it was acquired is
// taken away at night. `hunted` has NO rule about using items: the control that proves default deny (every use refused, nothing written, nothing offered). The day each unit was acquired is
// derived (the grants' "got" lines, item_moves' gives and passes), so the inflows are seeded the way the real routes write them. RNG_SEED=fixed:0.5 pins the rule's own draw: 1 + floor(0.5 * 5) = 3
// Flowers. Nights are run by the scheduled cron on a stepped clock. Run: node tests/use-item.mjs
import { readFileSync } from "node:fs";
import { ROOT, createGame, d1, freePort, join, migrate, newState, startRulesStub, startServer } from "./lib.mjs";

let pass = 0, fail = 0;
const check = (name, ok, detail = "") => { if (ok) { pass++; console.log(`  ok    ${name}`); } else { fail++; console.log(`  FAIL  ${name}${detail ? "  -> " + detail : ""}`); } };
const J = JSON.stringify;
const state = newState();
let srv, stub;
try {
  migrate(state);
  const rules = (slug) => readFileSync(`${ROOT}/tests/fixtures/games/${slug}/RULES.md`, "utf8");
  stub = await startRulesStub(await freePort(), { "/busterbenson/striking/main/RULES.md": rules("striking"), "/busterbenson/hunted/main/RULES.md": rules("hunted") });
  const g = await createGame(state, { slug: "striking", name: "Striking", max: 6, rulesBase: stub.base, repo: "busterbenson/striking" });
  const h = await createGame(state, { slug: "hunted", name: "Hunted", max: 6, rulesBase: stub.base, repo: "busterbenson/hunted" });
  d1(state, "CREATE TABLE IF NOT EXISTS dev_controls (key TEXT PRIMARY KEY, value TEXT)");
  const setClock = (iso) => d1(state, `INSERT INTO dev_controls (key, value) VALUES ('clock', '${iso}') ON CONFLICT (key) DO UPDATE SET value = excluded.value`);
  setClock("2026-03-08T19:00:00.000Z");
  const port = await freePort();
  srv = await startServer(state, port, ["DEV_MODE=1", `SITE_URL=http://127.0.0.1:${port}`, `RULES_BASE_URL=${stub.base}`, "RNG_SEED=fixed:0.5"]);
  const A = srv.base;
  const gid = d1(state, "SELECT id FROM games WHERE slug = 'striking'")[0].id, hid = d1(state, "SELECT id FROM games WHERE slug = 'hunted'")[0].id;
  const ana = await join(A, "striking", g.code, { email: "ana@example.com", name: "Ana", color: "teal" });
  const bo = await join(A, "striking", g.code, { email: "bo@example.com", name: "Bo", color: "cobalt" });
  const cy = await join(A, "striking", g.code, { email: "cy@example.com", name: "Cy", color: "jade" });
  const dee = await join(A, "striking", g.code, { email: "dee@example.com", name: "Dee", color: "vermilion" });
  const eli = await join(A, "striking", g.code, { email: "eli@example.com", name: "Eli", color: "orchid" });
  const hAna = await join(A, "hunted", h.code, { email: "ana@example.com", name: "Ana", color: "teal" });
  await join(A, "hunted", h.code, { email: "bo@example.com", name: "Bo", color: "cobalt" });
  d1(state, `UPDATE games SET status = 'playing', day = 6, phase = 'open' WHERE id = '${gid}'`);
  d1(state, `UPDATE games SET status = 'playing', day = 6, phase = 'open' WHERE id = '${hid}'`);
  for (const id of [gid, hid]) d1(state, `INSERT INTO days (game_id, n, starts_at, ends_at, status, electorate) VALUES ('${id}', 6, '2026-03-08T07:00:00.000Z', '2026-03-09T07:00:00.000Z', 'open', 4)`);
  const pid = (n, id = gid) => d1(state, `SELECT id FROM players WHERE game_id = '${id}' AND display_name = '${n}'`)[0].id;
  const held = (n, e, id = gid) => d1(state, `SELECT COALESCE(SUM(count), 0) AS n FROM player_items WHERE game_id = '${id}' AND player_id = '${pid(n, id)}' AND entry_id = '${e}'`)[0].n;
  const hold = (n, e, count, id = gid) => d1(state, `INSERT INTO player_items (game_id, player_id, entry_id, count) VALUES ('${id}', '${pid(n, id)}', '${e}', ${count}) ON CONFLICT (game_id, player_id, entry_id) DO UPDATE SET count = excluded.count`);
  // The inflows, written the way the routes write them: a grant is an item_moves row plus its "got" line (which carries the count and the day); a give or a pass is one item_moves row.
  const dayOf = (d) => (d === null ? "NULL" : String(d));
  const grant = (n, e, count, d, id = gid) => d1(state, [
    `INSERT INTO item_moves (game_id, kind, player_id, from_player_id, entry_id, rule, day, created_at) VALUES ('${id}', 'grant', '${pid(n, id)}', NULL, '${e}', NULL, ${dayOf(d)}, '2026-03-01T00:00:00.000Z')`,
    `INSERT INTO events (game_id, kind, text, created_at, day, phase, template, args, player_id) VALUES ('${id}', 'item_granted', '${n} got ${count === 1 ? "a" : count + " of"} Pebble (${e}).', '2026-03-01T00:00:00.000Z', ${dayOf(d)}, ${d === null ? "NULL" : "'day'"}, 'itemGranted', json_object('to', '${pid(n, id)}', 'entry', '${e}', 'count', ${count}), '${pid(n, id)}')`,
  ].join("; "));
  const flow = (kind, n, e, d, from) => d1(state, `INSERT INTO item_moves (game_id, kind, player_id, from_player_id, entry_id, rule, day, created_at) VALUES ('${gid}', '${kind}', '${pid(n)}', '${pid(from)}', '${e}', NULL, ${dayOf(d)}, '2026-03-01T00:00:00.000Z')`);
  const lines = (id, ...kinds) => d1(state, `SELECT kind, text, phase, day, template, night_seq FROM events WHERE game_id = '${id}' AND kind IN (${kinds.map((k) => `'${k}'`).join(",")}) ORDER BY id`);
  const nEvents = (id = gid) => d1(state, `SELECT COUNT(*) AS n FROM events WHERE game_id = '${id}'`)[0].n;
  const nMoves = (id = gid) => d1(state, `SELECT COUNT(*) AS n FROM item_moves WHERE game_id = '${id}'`)[0].n;
  const use = (who, entry, slug = "striking") => who.post(`/${slug}/api/use-item`, entry === undefined ? {} : { entry });
  const day = async (who, slug = "striking") => (await who.get(`/${slug}/api/day`)).data;
  const cron = async () => { const r = await fetch(`${A}/__scheduled?cron=*/5+*+*+*+*`, { signal: AbortSignal.timeout(30000) }); await r.text(); return r.status; };
  const USED = ["item_used"], MSG = /from the day after you got it \(710\.1\)\./;

  // Ana holds 4 Pebbles that came on days 1, 1 (one grant of 2), 4 (a give) and 5 (a pass). Bo holds 2: day 2 (a grant) and today, day 6 (a grant). Cy holds 2: one from before day 1 (a grant with no day)
  // and one passed on day 3. Dee holds 1 (day 1). Eli holds 1 (day 1). Nobody else holds anything. Ana's Flowers (the use gives some back) start at 0.
  grant("Ana", "I2", 2, 1); flow("give", "Ana", "I2", 4, "Bo"); flow("move", "Ana", "I2", 5, "Bo"); hold("Ana", "I2", 4);
  grant("Bo", "I2", 1, 2); grant("Bo", "I2", 1, 6); hold("Bo", "I2", 2);
  grant("Cy", "I2", 1, null); flow("move", "Cy", "I2", 3, "Bo"); hold("Cy", "I2", 2);
  grant("Dee", "I2", 1, 1); hold("Dee", "I2", 1);
  grant("Eli", "I2", 1, 1); hold("Eli", "I2", 1);

  console.log("what the day's answer offers: a control only for a held item some rule is about");
  const dAna = await day(ana), dBo = await day(bo), dCy = await day(cy), dMoss = await day(eli);
  check("api/day: Ana holds a Pebble that came on day 1: you.use_item lists only the Pebble, allowed, with rule 710 (nothing for items she doesn't hold)", J(dAna.you.use_item) === J({ I2: { name: "Pebble", allowed: true, rule: 710 } }), J(dAna.you.use_item));
  const anonDay = await (await fetch(`${A}/striking/api/day`)).json(), bo0 = lines(gid, ...USED).length;
  check("api/day: signed out, there is no you at all (so no Use control)", anonDay.you === null || anonDay.you === undefined, J(anonDay.you));
  const hd = await day(hAna, "hunted");
  check("api/day in a game whose rules have no using of items: you.use_item is null", hd.you.use_item === null, J(hd.you.use_item));
  check("Cy and Eli: a unit from before day 1 (a day of 0) and one from day 1 are both usable now", dCy.you.use_item.I2.allowed === true && dMoss.you.use_item.I2.allowed === true, J([dCy.you.use_item, dMoss.you.use_item]));
  check("Bo's oldest unit is from day 2: usable now (the oldest unit is the one a use takes)", dBo.you.use_item.I2.allowed === true, J(dBo.you.use_item));

  console.log("a use takes 1 and the rule's grant gives back, in one batch, public");
  const m0 = nMoves(), moved0 = (await day(ana)).you.moved;
  const ok = await use(ana, "I2");
  check("Ana uses a Pebble: 200; she holds 3 Pebbles and 3 Flowers (the rule's draw at RNG 0.5: 1 + floor(0.5 * 5))", ok.status === 200 && ok.data.ok && held("Ana", "I2") === 3 && held("Ana", "I1") === 3, ok.text + J([held("Ana", "I2"), held("Ana", "I1")]));
  check("History says 'Ana (Teal) used a Pebble (I2).' and then 'Ana got 3 of Flower (I1).', both on day 6 and public", J(lines(gid, "item_used", "item_granted").slice(-2).map((l) => l.text)) === J(["Ana (Teal) used a Pebble (I2).", "Ana got 3 of Flower (I1)."]), J(lines(gid, "item_used", "item_granted").slice(-3)));
  const evt = d1(state, `SELECT template, args, player_id, day, phase FROM events WHERE game_id = '${gid}' AND kind = 'item_used'`)[0];
  check("the used line is a day event with its own template (itemUsed; who and which item in its args)", evt.template === "itemUsed" && JSON.parse(evt.args).entry === "I2" && JSON.parse(evt.args).by === evt.player_id && evt.day === 6 && evt.phase === "day", J(evt));
  const feed = async () => (await (await fetch(`${A}/striking/api/game`)).json()).events.map((e) => e.text);
  check("the game feed (what History reads, public) has both lines for a visitor who is not signed in", (await feed()).includes("Ana (Teal) used a Pebble (I2).") && (await feed()).includes("Ana got 3 of Flower (I1)."));
  check("the use is recorded as the History line and the count, not as an item_moves row: the only new item_moves row is the grant of Flowers", nMoves() === m0 + 1 && d1(state, `SELECT kind, entry_id FROM item_moves WHERE game_id = '${gid}' ORDER BY id DESC LIMIT 1`)[0].kind === "grant", J(d1(state, `SELECT kind, entry_id FROM item_moves WHERE game_id = '${gid}' ORDER BY id DESC LIMIT 1`)));
  const dAfter = await day(ana);
  check("a use costs no move: Ana has not moved, can still move, and Pebbles are still offered; Flowers (no rule says anything about using them) are not", dAfter.you.moved === moved0 && dAfter.you.can.move.allowed === true && dAfter.you.use_item.I2?.allowed === true && dAfter.you.use_item.I1 === undefined, J(dAfter.you));

  console.log("`acquired` is the day each held unit came, oldest first: Bo's second unit is from today and is not usable yet");
  const bo1 = await use(bo, "I2");
  check("Bo uses a Pebble (his oldest, from day 2): 200, he holds 1 Pebble and 3 Flowers", bo1.status === 200 && held("Bo", "I2") === 1 && held("Bo", "I1") === 3, bo1.text);
  const bo2 = await use(bo, "I2"), boDay = await day(bo);
  check("the unit he still holds came today: a second use is refused 409 with the rule's own words (710.1), writes nothing, and the day's answer shows a disabled Use with that reason and the rule", bo2.status === 409 && MSG.test(bo2.data.error) && held("Bo", "I2") === 1 && boDay.you.use_item.I2.allowed === false && MSG.test(boDay.you.use_item.I2.reason) && boDay.you.use_item.I2.rule === 710 && lines(gid, ...USED).length === bo0 + 2, bo2.text + J(boDay.you.use_item));
  const cy1 = await use(cy, "I2"), cy2 = await use(cy, "I2");
  check("Cy's units came before day 1 (no day: 0) and on day 3: both uses land, one after the other; the second is not refused for the count the first changed", cy1.status === 200 && cy2.status === 200 && held("Cy", "I2") === 0 && held("Cy", "I1") === 6, cy1.text + cy2.text);

  console.log("refusals write nothing");
  const e1 = nEvents(), m1 = nMoves(), cnt = () => J(["Ana", "Bo", "Cy", "Dee", "Eli"].map((n) => [held(n, "I1"), held(n, "I2")]));
  const c1 = cnt();
  const none = await use(cy, "I2"), flower = await use(ana, "I1"), bad = await use(ana), nope = await use(ana, "I99"), anon = await fetch(`${A}/striking/api/use-item`, { method: "POST", headers: { "content-type": "application/json" }, body: J({ entry: "I2" }) });
  check("an item you no longer hold: 409 'You have no Pebble.'; an item no rule is about (a Flower): 409 'No rule lets you use that.'; no item named: 400; no such item: 404; signed out: 401; none writes a line, a row or a count",
    none.status === 409 && none.data.error === "You have no Pebble." && flower.status === 409 && flower.data.error === "No rule lets you use that." && bad.status === 400 && nope.status === 404 && anon.status === 401 && nEvents() === e1 && nMoves() === m1 && cnt() === c1,
    J([none.text, flower.text, bad.text, nope.text, anon.status, nEvents() - e1, cnt() === c1]));
  d1(state, `UPDATE players SET hearts = 0, dead_day = 2 WHERE game_id = '${gid}' AND display_name = 'Dee'`);
  const fromDead = await use(dee, "I2"), deeDay = await day(dee);
  check("a dead player is refused by rule 202 (every action asks it first): 403, and sees no Use controls (you.use_item is null: a dead player has no turn)", fromDead.status === 403 && /dead/.test(fromDead.data.error) && deeDay.you.use_item === null && held("Dee", "I2") === 1 && nEvents() === e1, fromDead.text + J(deeDay.you.use_item));
  d1(state, `UPDATE players SET hearts = 3, dead_day = NULL WHERE game_id = '${gid}' AND display_name = 'Dee'`);

  console.log("default deny: a game with no rule about using items refuses every use");
  hold("Ana", "I2", 1, hid); grant("Ana", "I2", 1, 1, hid);
  const eh = nEvents(hid), denied = await use(hAna, "I2", "hunted");
  check("in `hunted` (no useItem rule), a player who holds a Pebble is refused 409 \"The game's rules have no using of items.\"; nothing is written and she still holds it", denied.status === 409 && denied.data.error === "The game's rules have no using of items." && held("Ana", "I2", hid) === 1 && nEvents(hid) === eh && lines(hid, ...USED).length === 0, denied.text);

  console.log("two uses racing for one unit: one batch wins, the books agree");
  const l0 = lines(gid, ...USED).length, f0 = held("Dee", "I1");
  const race = await Promise.all([use(dee, "I2"), use(dee, "I2")]);
  const wins = race.filter((r) => r.status === 200), lost = race.filter((r) => r.status === 409);
  check("Dee holds one Pebble and uses it twice at once: exactly one 200 and one 409 ('The board changed under you.' or 'You have no Pebble.'); she holds 0, got Flowers once (3), and History has one used line",
    wins.length === 1 && lost.length === 1 && /changed under you|You have no Pebble/.test(lost[0].data.error) && held("Dee", "I2") === 0 && held("Dee", "I1") === f0 + 3 && lines(gid, ...USED).length === l0 + 1, race.map((r) => r.status + " " + r.text).join(" | "));

  console.log("a use racing the strike that kills the user: no item and no reward after the death");
  // The window is between the use's rules-check and its commit, and the local worker serves a request whole, so two real requests never land in it (tried: the strike and the use started 0..117 ms apart,
  // 40 rounds: always one whole request before the other). So the death is made to happen IN the window: with DEV_MODE the route runs the SQL in the dev_controls row "before_use_batch" between the two,
  // and the row here is exactly what a strike's commit does to Dee (rule 709.1: her last heart, dead_day = today).
  const before = { e: nEvents(), pebbles: held("Dee", "I2"), flowers: held("Dee", "I1") };
  d1(state, `UPDATE players SET hearts = 1, dead_day = NULL, ghost_day = NULL WHERE game_id = '${gid}' AND display_name = 'Dee'`);
  hold("Dee", "I2", 1);
  const kill = `UPDATE players SET hearts = 0, dead_day = 6 WHERE game_id = '${gid}' AND display_name = 'Dee'`;
  d1(state, `INSERT INTO dev_controls (key, value) VALUES ('before_use_batch', '${kill.replaceAll("'", "''")}') ON CONFLICT (key) DO UPDATE SET value = excluded.value`);
  const raced = await use(dee, "I2");
  d1(state, `DELETE FROM dev_controls WHERE key = 'before_use_batch'`);
  const deeNow = d1(state, `SELECT hearts, dead_day FROM players WHERE game_id = '${gid}' AND display_name = 'Dee'`)[0];
  check("Dee passes the rules' check, then her last heart goes before the use commits: 409 'The board changed under you.', she is dead, keeps her Pebble, got no Flowers, and no 'used' line was written",
    raced.status === 409 && /changed under you/.test(raced.data.error) && deeNow.dead_day === 6 && held("Dee", "I2") === 1 && held("Dee", "I1") === before.flowers && nEvents() === before.e, raced.status + " " + raced.text + J([deeNow, held("Dee", "I2"), held("Dee", "I1"), nEvents() - before.e]));
  d1(state, `UPDATE players SET hearts = 3, dead_day = NULL, ghost_day = NULL WHERE game_id = '${gid}'`);
  hold("Dee", "I2", before.pebbles); hold("Dee", "I1", before.flowers);

  console.log("the day's gates");
  const end = await eli.post("/striking/api/end-turn", {}), afterEnd = await use(eli, "I2"), eliDay = await day(eli);
  check("after End turn a use is refused 'Your turn has ended for today.' (202.4), nothing is offered, and nothing is written", end.status === 200 && afterEnd.status === 409 && afterEnd.data.error === "Your turn has ended for today." && held("Eli", "I2") === 1 && J(eliDay.you.use_item) === "{}", afterEnd.text + J(eliDay.you.use_item));
  const evLock = nEvents();
  setClock("2026-03-09T07:00:30.000Z");   // past the day's end, before the cron has locked it: the clock itself is the lock (107.1)
  const locked = await use(ana, "I2");
  check("during the midnight lock a use is refused 423 and writes nothing", locked.status === 423 && nEvents() === evLock && held("Ana", "I2") === 3, locked.text);

  console.log("the night takes the oldest units: a Pebble acquired 5 or more days ago goes");
  // Ana: 3 left, from days [1, 4, 5] (her day-1 unit was used first); night 6 takes the one from day 1. Eli: 1 from day 1, taken. Dee (0), Cy (0): nothing to take. Bo's is from today.
  const night0 = lines(gid, "item_taken").length;
  setClock("2026-03-09T07:00:05.000Z");
  await cron();
  const taken = lines(gid, "item_taken");
  check("night 6: Ana lost 1 Pebble (her day-1 unit, the oldest; she keeps the ones from days 4 and 5) and Eli lost his; nobody else lost one; the lines are night lines of day 6, in the night's order",
    taken.length === night0 + 2 && J(taken.map((l) => l.text).sort()) === J(["Ana lost a Pebble (I2).", "Eli lost a Pebble (I2)."]) && taken.every((l) => l.phase === "night" && l.day === 6 && l.night_seq > 0 && l.template === "itemTaken"), J(taken));
  check("the counts: Ana 2 Pebbles, Eli 0, Bo still 1 (his unit is from today)", held("Ana", "I2") === 2 && held("Eli", "I2") === 0 && held("Bo", "I2") === 1, J(["Ana", "Eli", "Bo"].map((n) => held(n, "I2"))));
  const t1 = lines(gid, "item_taken").length;
  await cron();
  check("a second cron on the same night takes nothing more (the board ran once)", lines(gid, "item_taken").length === t1 && held("Ana", "I2") === 2 && held("Eli", "I2") === 0);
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
