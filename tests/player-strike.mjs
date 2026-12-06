// Striking another player (rules 601.2, 603.1; capability `player-strike`, no migration): a real `wrangler dev` on a throwaway LOCAL D1 with two fixture games. `striking` has the fixture rule 709 (a TEST FIXTURE, not a
// rule of any real game): a living player next to another living player can punch them, they lose 1 heart (the last one too: 0 hearts is dead), once a day, and a strike of a creature (rule 708) counts as that punch,
// which is how ctx.today.strikes is proved. `hunted` has NO rule about striking players: the control that proves default deny. Run: node tests/player-strike.mjs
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
  srv = await startServer(state, port, ["DEV_MODE=1", `SITE_URL=http://127.0.0.1:${port}`, `RULES_BASE_URL=${stub.base}`]);
  const A = srv.base;
  const gid = d1(state, "SELECT id FROM games WHERE slug = 'striking'")[0].id, hid = d1(state, "SELECT id FROM games WHERE slug = 'hunted'")[0].id;
  const ana = await join(A, "striking", g.code, { email: "ana@example.com", name: "Ana", color: "teal" });
  const bo = await join(A, "striking", g.code, { email: "bo@example.com", name: "Bo", color: "cobalt" });
  const cy = await join(A, "striking", g.code, { email: "cy@example.com", name: "Cy", color: "jade" });
  const dee = await join(A, "striking", g.code, { email: "dee@example.com", name: "Dee", color: "vermilion" });
  const hAna = await join(A, "hunted", h.code, { email: "ana@example.com", name: "Ana", color: "teal" });
  await join(A, "hunted", h.code, { email: "bo@example.com", name: "Bo", color: "cobalt" });
  for (const id of [gid, hid]) d1(state, [
    `UPDATE games SET status = 'playing', day = 3, phase = 'open' WHERE id = '${id}'`,
    `INSERT INTO days (game_id, n, starts_at, ends_at, status, electorate) VALUES ('${id}', 3, '2026-03-08T08:00:00.000Z', '2026-03-09T08:00:00.000Z', 'open', 4)`,
  ].join("; "));
  const put = (n, x, y, id = gid) => d1(state, `UPDATE players SET x = ${x}, y = ${y}, z = 0 WHERE game_id = '${id}' AND display_name = '${n}'`);
  const pl = (n, id = gid) => d1(state, `SELECT hearts, dead_day, ghost_day FROM players WHERE game_id = '${id}' AND display_name = '${n}'`)[0];
  const creature = (entry, x, y, hearts, id = gid) => { d1(state, `INSERT INTO creatures (game_id, entry_id, x, y, z, hearts, appeared_day) VALUES ('${id}', '${entry}', ${x}, ${y}, 0, ${hearts}, 1)`); return d1(state, `SELECT MAX(id) AS id FROM creatures`)[0].id; };
  const lines = (id, ...kinds) => d1(state, `SELECT kind, text FROM events WHERE game_id = '${id}' AND kind IN (${kinds.map((k) => `'${k}'`).join(",")}) ORDER BY id`);
  const nEvents = (id = gid) => d1(state, `SELECT COUNT(*) AS n FROM events WHERE game_id = '${id}'`)[0].n;
  const KINDS = ["player_struck", "player_hurt", "died"];
  const punch = (who, color, slug = "striking") => who.post(`/${slug}/api/strike-player`, { player: color });
  const day = async (who, slug = "striking") => (await who.get(`/${slug}/api/day`)).data;

  // The scene: Ana (0,0) and Bo (1,0) are next to each other; Cy (7,7) and Dee (7,0) are far from everyone.
  put("Ana", 0, 0); put("Bo", 1, 0); put("Cy", 7, 7); put("Dee", 7, 0);

  console.log("what the day's answer offers: a control only for who you may strike");
  const d0 = await day(ana), dCy = await day(cy), dBo = await day(bo);
  check("api/day: you.strike_player lists Bo for Ana (with rule 709) and nothing else: not herself, not the far players, and no reason text",
    J(Object.keys(d0.you.strike_player)) === J(["cobalt"]) && d0.you.strike_player.cobalt.rule === 709 && !J(d0.you.strike_player).includes("next to"), J(d0.you.strike_player));
  check("api/day: Bo is offered Ana the same way; Cy, who is next to nobody, gets an empty list (a game with striking, none allowed now)", J(Object.keys(dBo.you.strike_player)) === J(["teal"]) && J(dCy.you.strike_player) === "{}", J([dBo.you.strike_player, dCy.you.strike_player]));
  const hd = await day(hAna, "hunted");
  check("api/day in a game whose rules have no striking of players: you.strike_player is null", hd.you.strike_player === null, J(hd.you.strike_player));
  const anonDay = (await (await fetch(`${A}/striking/api/day`)).json());
  check("a signed-out viewer has no you at all (so no Strike control)", anonDay.you === null || anonDay.you === undefined, J(anonDay.you));

  console.log("a strike takes 1 heart and is public");
  const ok = await punch(ana, "cobalt");
  check("Ana strikes Bo: 200; he has 2 hearts; History has 'Ana (Teal) struck Bo (Cobalt).' and then 'Bo lost 1 heart and has 2 left.'",
    ok.status === 200 && ok.data.ok && pl("Bo").hearts === 2 && pl("Bo").dead_day === null && J(lines(gid, ...KINDS).map((l) => l.text)) === J(["Ana (Teal) struck Bo (Cobalt).", "Bo lost 1 heart and has 2 left."]), ok.text + J(lines(gid, ...KINDS)));
  const evt = d1(state, `SELECT template, args, player_id, day FROM events WHERE game_id = '${gid}' AND kind = 'player_struck'`)[0];
  check("the struck line is a public History event of the day (template playerStruck, striker and target in its args, the striker as its player)", evt.template === "playerStruck" && JSON.parse(evt.args).by === evt.player_id && JSON.parse(evt.args).target && evt.day === 3, J(evt));
  const feed = async () => (await (await fetch(`${A}/striking/api/game`)).json()).events.map((e) => e.text);
  check("the game feed (public: api/game's events, which History reads) has both lines for a visitor who is not signed in", (await feed()).includes("Ana (Teal) struck Bo (Cobalt).") && (await feed()).includes("Bo lost 1 heart and has 2 left."), J(await feed()));
  const dAfter = await day(ana);
  check("a strike costs no move: Ana has not moved and can still move", dAfter.you.moved === false && dAfter.you.can.move.allowed === true);

  console.log("once a day, read from ctx.today.strikes");
  const e1 = nEvents(), again = await punch(ana, "cobalt"), dAgain = await day(ana);
  check("a second punch by Ana the same day is refused 409 with the rule's words (709.1), writes nothing, and is no longer offered", again.status === 409 && again.data.error === "You have already punched today (709.1)." && nEvents() === e1 && pl("Bo").hearts === 2 && J(dAgain.you.strike_player) === "{}", again.text + J(dAgain.you.strike_player));
  const blob = creature("C1", 2, 0, 3);   // hostile Blob next to Bo (rule 708)
  const hit = await bo.post("/striking/api/strike", { creature: blob });
  check("Bo strikes a hostile Blob (rule 708): 200", hit.status === 200, hit.text);
  const e2 = nEvents(), boPunch = await punch(bo, "teal");
  check("Bo's strike of a creature counts as his punch: he may not punch Ana today (409 709.1), nothing written, Ana keeps her hearts", boPunch.status === 409 && boPunch.data.error === "You have already punched today (709.1)." && nEvents() === e2 && pl("Ana").hearts === 3, boPunch.text);
  put("Cy", 0, 1);   // next to Ana (0,0) and Bo (1,0): Cy has struck nothing today
  const cyPunch = await punch(cy, "teal");
  check("Cy, who has struck nothing today, may punch Ana: 200, she has 2 hearts (another player's strikes do not count against him)", cyPunch.status === 200 && pl("Ana").hearts === 2, cyPunch.text);
  put("Cy", 7, 7);

  console.log("the last heart: a player at 0 hearts is dead");
  d1(state, `DELETE FROM events WHERE game_id = '${gid}' AND kind IN ('player_struck', 'creature_struck')`);   // the day's record again: Cy has not struck
  d1(state, `UPDATE players SET hearts = 1 WHERE game_id = '${gid}' AND display_name = 'Dee'`); put("Dee", 7, 6);
  const kill = await punch(cy, "vermilion"), dead = pl("Dee");
  check("Cy punches Dee on her last heart: 0 hearts, dead_day 3 (no ghost yet); History: struck, lost 1 heart and has 0 left, Dee died",
    kill.status === 200 && dead.hearts === 0 && dead.dead_day === 3 && dead.ghost_day === null && J(lines(gid, ...KINDS).slice(-3).map((l) => l.text)) === J(["Cy (Jade) struck Dee (Vermilion).", "Dee lost 1 heart and has 0 left.", "Dee died."]), kill.text + J(lines(gid, ...KINDS).slice(-3)));
  const deeDay = await day(dee);
  check("Dee is dead in the day's answer (state dead) and is offered no strikes (null)", deeDay.you.state === "dead" && deeDay.you.strike_player === null, J([deeDay.you.state, deeDay.you.strike_player]));
  const e3 = nEvents(), deadHit = await punch(ana, "vermilion");
  d1(state, `UPDATE players SET dead_day = NULL, hearts = 3 WHERE game_id = '${gid}' AND display_name = 'Dee'`);
  check("a punch at a dead player is refused by the rule (709.1 says living) and writes nothing", deadHit.status === 409 && /living player/.test(deadHit.data.error) && nEvents() === e3, deadHit.text);

  console.log("refusals write nothing");
  d1(state, `DELETE FROM events WHERE game_id = '${gid}' AND kind IN ('player_struck', 'creature_struck')`);   // a fresh day's record, so only the refusals below are in play
  put("Ana", 0, 0); put("Bo", 6, 6); put("Cy", 3, 3); put("Dee", 7, 0);
  const e4 = nEvents();
  const far = await punch(ana, "vermilion"), self = await punch(ana, "teal"), none = await punch(ana, "no-such-color"), bad = await ana.post("/striking/api/strike-player", {}), anon = await fetch(`${A}/striking/api/strike-player`, { method: "POST", headers: { "content-type": "application/json" }, body: J({ player: "cobalt" }) });
  check("not next to them: 409 with the rule's own words (709.1); yourself: 409 (the fixture rule refuses first: nobody is next to themselves; the engine's own self refusal is pinned in tests/engine.mjs); a color nobody has: 404; no player named: 400; signed out: 401; none of them writes a line or takes a heart",
    far.status === 409 && far.data.error === "You need to be next to them (709.1)." && self.status === 409 && self.data.error === "You need to be next to them (709.1)." && none.status === 404 && bad.status === 400 && anon.status === 401 && nEvents() === e4 && pl("Dee").hearts === 3, J([far.text, self.text, none.text, bad.text, anon.status]));
  d1(state, `UPDATE players SET hearts = 0, dead_day = 2 WHERE game_id = '${gid}' AND display_name = 'Cy'`);
  put("Cy", 6, 6);
  const fromDead = await punch(cy, "cobalt");
  check("a dead striker is refused by rule 202 (every action asks it first): 403, nothing written", fromDead.status === 403 && /dead/.test(fromDead.data.error) && nEvents() === e4, fromDead.text);
  d1(state, `UPDATE players SET hearts = 3, dead_day = NULL WHERE game_id = '${gid}' AND display_name = 'Cy'`);

  console.log("default deny: a game with no rule about striking players refuses every strike");
  put("Ana", 0, 0, hid); put("Bo", 1, 0, hid);
  const eh = nEvents(hid), denied = await punch(hAna, "cobalt", "hunted");
  check("in `hunted` (no strikePlayer rule), a living player next to another is refused 409 \"The game's rules have no striking of players.\"; nothing is written and Bo keeps 3 hearts",
    denied.status === 409 && denied.data.error === "The game's rules have no striking of players." && pl("Bo", hid).hearts === 3 && nEvents(hid) === eh && lines(hid, ...KINDS).length === 0, denied.text);

  console.log("two strikes racing for one player: one batch wins, the books agree");
  put("Ana", 0, 0); put("Bo", 6, 6); put("Cy", 0, 2); put("Dee", 0, 1);   // Dee (0,1) is next to Ana (0,0) and Cy (0,2)
  d1(state, `UPDATE players SET hearts = 3 WHERE game_id = '${gid}'`);
  const sBefore = lines(gid, "player_struck").length, race = await Promise.all([punch(ana, "vermilion"), punch(cy, "vermilion")]);
  const wins = race.filter((r) => r.status === 200).length;
  check("Ana and Cy punch Dee at once: every answer is a 200 or a 409 'The board changed under you.', at least one lands, and Dee's hearts and the struck lines agree with the wins",
    race.every((r) => r.status === 200 || r.status === 409) && wins >= 1 && pl("Dee").hearts === 3 - wins && lines(gid, "player_struck").length === sBefore + wins && lines(gid, "player_hurt").filter((l) => /^Dee /.test(l.text)).length >= wins, race.map((r) => r.status + " " + r.text).join(" | "));

  console.log("one striker, two targets at once: the once-a-day record can't be raced");
  d1(state, `DELETE FROM events WHERE game_id = '${gid}' AND kind IN ('player_struck', 'creature_struck')`);
  d1(state, `UPDATE players SET hearts = 3, dead_day = NULL, ghost_day = NULL WHERE game_id = '${gid}'`);
  put("Ana", 0, 0); put("Bo", 1, 0); put("Dee", 0, 1); put("Cy", 7, 7);   // Ana is next to both Bo and Dee
  const two = await Promise.all([punch(ana, "cobalt"), punch(ana, "vermilion")]);
  const anaLines = d1(state, `SELECT COUNT(*) AS n FROM events e JOIN players p ON p.id = e.player_id WHERE e.game_id = '${gid}' AND e.kind = 'player_struck' AND p.display_name = 'Ana'`)[0].n;
  check("Ana punches Bo and Dee at once: exactly one lands (the other is a 409: the rule refused it, or the day's record had grown under it), one struck line, and one of them has 2 hearts",
    two.filter((r) => r.status === 200).length === 1 && two.every((r) => r.status === 200 || r.status === 409) && anaLines === 1 && pl("Bo").hearts + pl("Dee").hearts === 5, two.map((r) => r.status + " " + r.text).join(" | "));

  console.log("a striker killed in the same breath: no strike lands after their death");
  d1(state, `DELETE FROM events WHERE game_id = '${gid}' AND kind IN ('player_struck', 'creature_struck', 'died', 'player_hurt')`);
  d1(state, `UPDATE players SET hearts = 3, dead_day = NULL, ghost_day = NULL WHERE game_id = '${gid}'`);
  d1(state, `UPDATE players SET hearts = 1 WHERE game_id = '${gid}' AND display_name = 'Bo'`); put("Dee", 7, 0);
  const duel = await Promise.all([punch(ana, "cobalt"), punch(bo, "teal")]);
  const evs = d1(state, `SELECT e.id, e.kind, p.display_name AS who FROM events e JOIN players p ON p.id = e.player_id WHERE e.game_id = '${gid}' AND e.kind IN ('player_struck', 'died') ORDER BY e.id`);
  const boDied = evs.find((e) => e.kind === "died" && e.who === "Bo"), boLate = boDied ? evs.filter((e) => e.kind === "player_struck" && e.who === "Bo" && e.id > boDied.id).length : 0;
  check("Ana (3 hearts) and Bo (1 heart) punch each other at once: at least one lands (the other is a 200, a 409 'The board changed under you.', or a 403 'You're dead' if it was asked after the death), every 200 has its struck line, and if Bo died no punch of his is recorded after his death",
    duel.every((r) => [200, 403, 409].includes(r.status)) && duel.some((r) => r.status === 200) && evs.filter((e) => e.kind === "player_struck").length === duel.filter((r) => r.status === 200).length && boLate === 0, duel.map((r) => r.status + " " + r.text).join(" | ") + J(evs));

  console.log("a move racing the strike that kills the mover: the piece lies where it fell (603.1)");
  d1(state, `DELETE FROM events WHERE game_id = '${gid}' AND kind IN ('player_struck', 'creature_struck', 'died', 'player_hurt', 'piece_moved')`);
  d1(state, `DELETE FROM day_turns WHERE game_id = '${gid}'`);
  d1(state, `UPDATE players SET hearts = 3, dead_day = NULL, ghost_day = NULL WHERE game_id = '${gid}'`);
  d1(state, `UPDATE players SET hearts = 1 WHERE game_id = '${gid}' AND display_name = 'Bo'`); put("Ana", 0, 0); put("Bo", 1, 0); put("Dee", 7, 0); put("Cy", 7, 7);
  const mv = await Promise.all([punch(ana, "cobalt"), bo.post("/striking/api/action", { kind: "move", x: 2, y: 0 })]);
  const bo2 = d1(state, `SELECT x, y, dead_day FROM players WHERE game_id = '${gid}' AND display_name = 'Bo'`)[0];
  const ev2 = d1(state, `SELECT e.id, e.kind FROM events e JOIN players p ON p.id = e.player_id WHERE e.game_id = '${gid}' AND p.display_name = 'Bo' AND e.kind IN ('piece_moved', 'died')`);
  const diedAt = ev2.find((e) => e.kind === "died")?.id, movedAt = ev2.find((e) => e.kind === "piece_moved")?.id;
  check("Ana kills Bo (1 heart) while Bo moves: Bo is dead, and he is on 2,0 only if his move was recorded before his death; otherwise he lies on 1,0",
    mv[0].status === 200 && bo2.dead_day === 3 && diedAt && (movedAt ? movedAt < diedAt && bo2.x === 2 : bo2.x === 1 && bo2.y === 0), mv.map((r) => r.status + " " + r.text).join(" | ") + J([bo2, ev2]));

  console.log("the day's gates");
  d1(state, `DELETE FROM events WHERE game_id = '${gid}' AND kind IN ('player_struck', 'creature_struck')`);
  put("Cy", 4, 4); put("Dee", 4, 5);
  const end = await cy.post("/striking/api/end-turn", {}), afterEnd = await punch(cy, "vermilion"), cyDay = await day(cy);
  check("after End turn a punch is refused 'Your turn has ended for today.' (202.4) and nothing is offered", end.status === 200 && afterEnd.status === 409 && afterEnd.data.error === "Your turn has ended for today." && pl("Dee").hearts >= 1 && J(cyDay.you.strike_player) === "{}", afterEnd.text);
  const evLock = nEvents();
  setClock("2026-03-09T08:00:30.000Z");   // past the day's end, before the cron has locked it: the clock itself is the lock (107.1)
  const locked = await punch(ana, "vermilion");
  check("during the midnight lock a punch is refused 423 and writes nothing", locked.status === 423 && nEvents() === evLock, locked.text);
  setClock("2026-03-08T19:00:00.000Z");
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
