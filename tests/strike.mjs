// Striking a creature (rules 601.2, 601.3; capability `creature-strike`, no migration): a real `wrangler dev` on a throwaway LOCAL D1 with two fixture games. `striking` has the fixture rule 708 (a TEST FIXTURE,
// not a rule of any real game): a living player next to a hostile creature can strike it and it loses 1 heart, but never its last heart unless two living players flank it. `hunted` has NO rule about strikes:
// the control that proves default deny (every strike refused, nothing written, nothing offered). Creatures are put on the board with direct INSERTs into the throwaway local D1. Run: node tests/strike.mjs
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
  const creature = (entry, x, y, hearts, id = gid) => { d1(state, `INSERT INTO creatures (game_id, entry_id, x, y, z, hearts, appeared_day) VALUES ('${id}', '${entry}', ${x}, ${y}, 0, ${hearts}, 1)`); return d1(state, `SELECT MAX(id) AS id FROM creatures`)[0].id; };
  const row = (id) => d1(state, `SELECT hearts, gone_day FROM creatures WHERE id = ${id}`)[0];
  const lines = (id, ...kinds) => d1(state, `SELECT kind, text FROM events WHERE game_id = '${id}' AND kind IN (${kinds.map((k) => `'${k}'`).join(",")}) ORDER BY id`);
  const nEvents = (id = gid) => d1(state, `SELECT COUNT(*) AS n FROM events WHERE game_id = '${id}'`)[0].n;
  const KINDS = ["creature_struck", "creature_hurt", "creature_died"];
  const strike = (who, id, slug = "striking") => who.post(`/${slug}/api/strike`, { creature: id });
  const day = async (who, slug = "striking") => (await who.get(`/${slug}/api/day`)).data;

  // The scene: Ana at (0,0). A hostile Blob (3 hearts) next to her at (1,0), a Blob with 1 heart at (0,1), a far Blob at (5,5), a neutral Moth at (-1,0). Bo, Cy and Dee are far away.
  put("Ana", 0, 0); put("Bo", 6, 6); put("Cy", 7, 7); put("Dee", 7, 0);
  const blob = creature("C1", 1, 0, 3), weak = creature("C1", 0, 1, 1), far = creature("C1", 5, 5, 3), moth = creature("C2", -1, 0, 2);

  console.log("what the day's answer offers: a control only for what you may strike");
  const d0 = await day(ana), dCy = await day(cy);
  check("api/day: you.strike lists the two hostile creatures next to Ana (with rule 708) and nothing else: not the far Blob, not the neutral Moth, and no reason text for them",
    J(Object.keys(d0.you.strike).sort()) === J([String(blob), String(weak)].sort()) && d0.you.strike[blob].rule === 708 && d0.you.strike[weak].rule === 708 && !J(d0.you.strike).includes("next to it"), J(d0.you.strike));
  check("api/day: Cy, who is next to nothing, gets an empty list (a game with striking, none allowed now)", J(dCy.you.strike) === "{}", J(dCy.you.strike));
  const hd = await day(hAna, "hunted");
  check("api/day in a game whose rules have no striking: you.strike is null", hd.you.strike === null, J(hd.you.strike));
  const anonDay = (await (await fetch(`${A}/striking/api/day`)).json());
  check("a signed-out viewer has no you at all (so no Strike control)", anonDay.you === null || anonDay.you === undefined, J(anonDay.you));

  console.log("a strike takes 1 heart and is public");
  const ok = await strike(ana, blob);
  check("Ana strikes the Blob: 200; it has 2 hearts; History has 'Ana (Teal) struck Blob.' and then 'Blob lost 1 heart and has 2 left.'",
    ok.status === 200 && ok.data.ok && row(blob).hearts === 2 && J(lines(gid, ...KINDS).map((l) => l.text)) === J(["Ana (Teal) struck Blob.", "Blob lost 1 heart and has 2 left."]), ok.text + J(lines(gid, ...KINDS)));
  const evt = d1(state, `SELECT template, args, player_id, day FROM events WHERE game_id = '${gid}' AND kind = 'creature_struck'`)[0];
  check("the struck line is a public History event of the day (template creatureStruck, who and which creature in its args)", evt.template === "creatureStruck" && JSON.parse(evt.args).creature === blob && JSON.parse(evt.args).by === evt.player_id && evt.day === 3, J(evt));
  const feed = async (headers = {}) => (await (await fetch(`${A}/striking/api/game`, { headers })).json()).events.map((e) => e.text);
  check("the game feed (public: api/game's events, which History reads) has the strike line for a visitor who is not signed in", (await feed()).includes("Ana (Teal) struck Blob.") && (await feed()).includes("Blob lost 1 heart and has 2 left."), J(await feed()));
  const dAfter = await day(ana);
  check("a strike costs no move: Ana has not moved, can still move, and can strike again", dAfter.you.moved === false && dAfter.you.can.move.allowed === true && dAfter.you.strike[blob] !== undefined);
  const again = await strike(ana, blob);
  check("a second strike the same day is allowed (no once-a-day in the platform): 1 heart left", again.status === 200 && row(blob).hearts === 1, again.text);

  console.log("the last heart: guarded unless two living players flank it");
  const e1 = nEvents(), last = await strike(ana, blob);
  check("a third strike, unflanked, lands as a strike but the Blob stays at 1 heart and alive: one 'struck' line, no heart line", last.status === 200 && row(blob).hearts === 1 && row(blob).gone_day === null && nEvents() - e1 === 1 && lines(gid, "creature_hurt").length === 2, last.text);
  put("Bo", 2, 0);   // opposite Ana across the Blob at (1,0): two living players flank it
  const flanked = await strike(bo, blob);
  check("with Bo opposite Ana, Bo's strike takes the last heart: 0 hearts, the Blob leaves the board (gone_day 3); History: struck, lost 1 heart and has 0 left, Blob died",
    flanked.status === 200 && row(blob).hearts === 0 && row(blob).gone_day === 3 && J(lines(gid, ...KINDS).slice(-3).map((l) => l.text)) === J(["Bo (Cobalt) struck Blob.", "Blob lost 1 heart and has 0 left.", "Blob died."]), flanked.text + J(lines(gid, ...KINDS).slice(-3)));
  const gone = await strike(ana, blob), dGone = await day(ana);
  check("a creature that died is no longer on the board: striking it is 404, and it is not offered", gone.status === 404 && dGone.you.strike[blob] === undefined, gone.text);

  console.log("refusals write nothing");
  const e2 = nEvents();
  const farR = await strike(ana, far), mothR = await strike(ana, moth), none = await strike(ana, 99999), bad = await ana.post("/striking/api/strike", {}), anon = await fetch(`${A}/striking/api/strike`, { method: "POST", headers: { "content-type": "application/json" }, body: J({ creature: weak }) });
  check("not next to it: 409 with the rule's own words (708.1); a neutral creature: 409; no such creature: 404; no creature named: 400; signed out: 401; none of them writes a line or a heart",
    farR.status === 409 && farR.data.error === "You need to be next to it (708.1)." && mothR.status === 409 && /hostile/.test(mothR.data.error) && none.status === 404 && bad.status === 400 && anon.status === 401 && nEvents() === e2 && row(far).hearts === 3 && row(moth).hearts === 2, J([farR.text, mothR.text, none.text, bad.text, anon.status]));
  d1(state, `UPDATE players SET hearts = 0, dead_day = 2 WHERE game_id = '${gid}' AND display_name = 'Dee'`); put("Dee", 5, 4);
  const fromDead = await strike(dee, far), deeDay = await day(dee);
  check("a dead player is refused by rule 202 (every action asks it first): 403, and sees no Strike controls (you.strike is null)", fromDead.status === 403 && /dead/.test(fromDead.data.error) && deeDay.you.strike === null && row(far).hearts === 3, fromDead.text + J(deeDay.you.strike));
  d1(state, `UPDATE players SET dead_day = 1, ghost_day = 2 WHERE game_id = '${gid}' AND display_name = 'Dee'`);
  const fromGhost = await strike(dee, far), ghostDay = await day(dee);
  check("a Ghost is refused by the fixture rule (708 says a living player): 403, and is offered no Strike", fromGhost.status === 403 && /living player/.test(fromGhost.data.error) && J(ghostDay.you.strike) === "{}" && row(far).hearts === 3, fromGhost.text + J(ghostDay.you.strike));
  d1(state, `UPDATE players SET hearts = 3, dead_day = NULL, ghost_day = NULL WHERE game_id = '${gid}' AND display_name = 'Dee'`);

  console.log("default deny: a game with no rule about strikes refuses every strike");
  put("Ana", 0, 0, hid);
  const hBlob = creature("C1", 1, 0, 3, hid), eh = nEvents(hid);
  const denied = await strike(hAna, hBlob, "hunted");
  check("in `hunted` (no strikeCreature rule), a living player next to a hostile creature is refused 409 \"The game's rules have no striking.\"; nothing is written and the Blob keeps 3 hearts",
    denied.status === 409 && denied.data.error === "The game's rules have no striking." && row(hBlob).hearts === 3 && nEvents(hid) === eh && lines(hid, ...KINDS).length === 0, denied.text);

  console.log("a rule's hurt after a MOVE (fixture rule 714): the move that completes a flank takes a 1-heart creature's last heart (Buster, 2026-12-08)");
  const move = (who, x, y, slug = "striking") => who.post(`/${slug}/api/action`, { kind: "move", x, y, z: 0 });
  const resetMoves = () => d1(state, `DELETE FROM day_turns WHERE game_id = '${gid}'`);
  const whereIs = (name) => d1(state, `SELECT x, y FROM players WHERE game_id = '${gid}' AND display_name = '${name}'`)[0];
  put("Ana", 1, -1); put("Bo", 2, -2); put("Cy", 7, 7); put("Dee", 7, 0);
  const kill = creature("C1", 1, -2, 1), hurtBefore = lines(gid, "creature_hurt").length;
  const flankMove = await move(ana, 0, -2);   // Ana steps to (0,-2): Bo is at (2,-2), the Blob at (1,-2) between them
  check("Ana's move completes a flank of the 1-heart Blob: 200; she moved; it has 0 hearts and left the board (gone_day 3)", flankMove.status === 200 && J(whereIs("Ana")) === J({ x: 0, y: -2 }) && row(kill).hearts === 0 && row(kill).gone_day === 3, flankMove.text + J(row(kill)));
  const hist = lines(gid, "piece_moved", ...KINDS).slice(-3).map((l) => l.text);
  check("History: moved, then 'Blob lost 1 heart and has 0 left.', then 'Blob died.'", /^Ana \(Teal\) moved to /.test(hist[0]) && J(hist.slice(1)) === J(["Blob lost 1 heart and has 0 left.", "Blob died."]) && lines(gid, "creature_hurt").length === hurtBefore + 1, J(hist));
  put("Dee", 3, 3); put("Cy", 5, 5); resetMoves();
  const hB = lines(gid, "creature_hurt").length, eB = nEvents();
  const calm = await move(dee, 2, 3);   // a move that flanks nothing: the 1-heart Blob at (0,1) stays, and no hurt line is written
  check("a move that completes no flank writes only the move: 200, the 1-heart Blob keeps its heart, no new hurt line", calm.status === 200 && row(weak).hearts === 1 && row(weak).gone_day === null && lines(gid, "creature_hurt").length === hB && nEvents() === eB + 1, calm.text);

  console.log("a hurt for a creature that is not on the board is refused like any bad effect, and writes nothing");
  put("Cy", 2, -3); resetMoves();
  const eBad = nEvents(), bad714 = await move(cy, 3, -3);
  await new Promise((r) => setTimeout(r, 500));   // the worker's console.error reaches srv.log() a moment after the response
  check("the fixture returns a hurt for creature 999999: the move is a 500 'A rule could not be checked', Cy did not move, nothing was written", bad714.status === 500 && J(whereIs("Cy")) === J({ x: 2, y: -3 }) && nEvents() === eBad && /hurt names creature 999999, which is not on the board/.test(srv.log()), bad714.text + srv.log().slice(-600));

  console.log("two moves racing to take one creature's last heart: one hurt, one death");
  put("Ana", 1, 2); put("Dee", 2, 1); put("Bo", 4, 2); put("Cy", 2, 4); resetMoves();
  const raceBlob = creature("C1", 2, 2, 1), hR = lines(gid, "creature_hurt").length, dR = lines(gid, "creature_died").length;
  const mrace = await Promise.all([move(bo, 3, 2), move(cy, 2, 3)]);
  check("Bo and Cy each complete a different flank of the same 1-heart Blob at once: each is a 200 or a 409 'The board changed under you.', the Blob is gone, and History has exactly one hurt line and one death line for it",
    mrace.every((r) => r.status === 200 || r.status === 409) && mrace.some((r) => r.status === 200) && row(raceBlob).hearts === 0 && row(raceBlob).gone_day === 3 && lines(gid, "creature_hurt").length === hR + 1 && lines(gid, "creature_died").length === dR + 1, mrace.map((r) => r.status + " " + r.text).join(" | "));
  put("Ana", 0, 0); put("Bo", 6, 6); put("Cy", 0, -1); put("Dee", 5, 4); resetMoves();

  console.log("two strikes racing: one batch wins, the books agree");
  put("Ana", 0, 0); put("Bo", 6, 6); put("Cy", 0, -1);
  const twoHeart = creature("C1", 1, 1, 2), evBefore = lines(gid, "creature_hurt").length, stBefore = lines(gid, "creature_struck").length;
  const race = await Promise.all([strike(ana, twoHeart), strike(cy, twoHeart)]);
  const wins = race.filter((r) => r.status === 200).length;
  check("two strikes at once on a 2-heart Blob nobody flanks: the last heart is never taken (it ends at 1), and every struck line has its own landed 200 (the loser is a 409 'The board changed under you.' or a no-op strike at 1 heart)",
    race.every((r) => r.status === 200 || r.status === 409) && wins >= 1 && row(twoHeart).hearts === 1 && row(twoHeart).gone_day === null && lines(gid, "creature_hurt").length === evBefore + 1 && lines(gid, "creature_struck").length === stBefore + wins, race.map((r) => r.status + " " + r.text).join(" | "));

  console.log("the day's gates");
  put("Cy", 5, 4);   // next to the far Blob at (5,5)
  const end = await cy.post("/striking/api/end-turn", {}), afterEnd = await strike(cy, far), cyDay = await day(cy);
  check("after End turn a strike is refused 'Your turn has ended for today.' (202.4) and nothing is offered", end.status === 200 && afterEnd.status === 409 && afterEnd.data.error === "Your turn has ended for today." && row(far).hearts === 3 && J(cyDay.you.strike) === "{}", afterEnd.text);
  const evLock = nEvents();
  setClock("2026-03-09T08:00:30.000Z");   // past the day's end, before the cron has locked it: the clock itself is the lock (107.1)
  const locked = await strike(ana, twoHeart);
  check("during the midnight lock a strike is refused 423 and writes nothing", locked.status === 423 && nEvents() === evLock, locked.text);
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
