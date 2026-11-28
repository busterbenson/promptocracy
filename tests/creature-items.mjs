// Giving an item to a creature (rule 704.1; capability `creature-items`, migration 0030): a real `wrangler dev` on a throwaway LOCAL D1 with the fixture game `hunted`. Its rule 707 (a TEST FIXTURE, not a rule of
// any real game) lets a living player next to a creature give it a Flower (I1); a hostile creature eats it and loses 1 heart, a neutral one (the Moth, C2) keeps it. The Pebble (I2) has no rule about it.
// Creatures are put on the board with direct INSERTs into the throwaway local D1 (no curl, nothing touches Cloudflare). Run: node tests/creature-items.mjs
import { createHash } from "node:crypto";
import { ROOT, createGame, d1, freePort, join, migrate, newState, startRulesStub, startServer } from "./lib.mjs";
import { readFileSync } from "node:fs";

let pass = 0, fail = 0;
const check = (name, ok, detail = "") => { if (ok) { pass++; console.log(`  ok    ${name}`); } else { fail++; console.log(`  FAIL  ${name}${detail ? "  -> " + detail : ""}`); } };
const J = JSON.stringify;
const state = newState();
let srv, stub;
try {
  migrate(state);
  const cols = (t) => d1(state, `SELECT name FROM pragma_table_info('${t}')`).map((r) => r.name);
  check("migration 0030 makes creature_items (a count per creature and item) and creature_item_moves (gives and eats)",
    ["game_id", "creature_id", "entry_id", "count"].every((c) => cols("creature_items").includes(c)) && ["kind", "creature_id", "from_player_id", "entry_id", "rule", "day"].every((c) => cols("creature_item_moves").includes(c)));
  stub = await startRulesStub(await freePort(), { "/busterbenson/hunted/main/RULES.md": readFileSync(ROOT + "/tests/fixtures/games/hunted/RULES.md", "utf8") });
  const g = await createGame(state, { slug: "hunted", name: "Hunted", max: 6, rulesBase: stub.base, repo: "busterbenson/hunted" });
  d1(state, "CREATE TABLE IF NOT EXISTS dev_controls (key TEXT PRIMARY KEY, value TEXT)");
  const setClock = (iso) => d1(state, `INSERT INTO dev_controls (key, value) VALUES ('clock', '${iso}') ON CONFLICT (key) DO UPDATE SET value = excluded.value`);
  setClock("2026-03-08T19:00:00.000Z");
  const port = await freePort();
  srv = await startServer(state, port, ["DEV_MODE=1", `SITE_URL=http://127.0.0.1:${port}`, `RULES_BASE_URL=${stub.base}`]);
  const A = srv.base;
  const gid = d1(state, "SELECT id FROM games WHERE slug = 'hunted'")[0].id;
  const ana = await join(A, "hunted", g.code, { email: "ana@example.com", name: "Ana", color: "teal" });
  const bo = await join(A, "hunted", g.code, { email: "bo@example.com", name: "Bo", color: "cobalt" });
  const cy = await join(A, "hunted", g.code, { email: "cy@example.com", name: "Cy", color: "jade" });
  const dee = await join(A, "hunted", g.code, { email: "dee@example.com", name: "Dee", color: "vermilion" });
  const TOKEN = "mod-token-0123456789abcdefghij";
  d1(state, [
    `UPDATE games SET status = 'playing', day = 3, phase = 'open', moderator_token_hash = '${createHash("sha256").update(TOKEN).digest("hex")}' WHERE id = '${gid}'`,
    `INSERT INTO days (game_id, n, starts_at, ends_at, status, electorate) VALUES ('${gid}', 3, '2026-03-08T08:00:00.000Z', '2026-03-09T08:00:00.000Z', 'open', 4)`,
  ].join("; "));
  const pid = (n) => d1(state, `SELECT id FROM players WHERE game_id = '${gid}' AND display_name = '${n}'`)[0].id;
  const put = (n, x, y) => d1(state, `UPDATE players SET x = ${x}, y = ${y}, z = 0 WHERE game_id = '${gid}' AND display_name = '${n}'`);
  const setFlowers = (n, count) => d1(state, `DELETE FROM player_items WHERE game_id = '${gid}' AND player_id = '${pid(n)}'; INSERT INTO player_items (game_id, player_id, entry_id, count) VALUES ('${gid}', '${pid(n)}', 'I1', ${count})`);
  const held = (n, e = "I1") => d1(state, `SELECT COALESCE(SUM(count), 0) AS n FROM player_items WHERE game_id = '${gid}' AND player_id = '${pid(n)}' AND entry_id = '${e}'`)[0].n;
  const holds = (id, e = "I1") => d1(state, `SELECT COALESCE(SUM(count), 0) AS n FROM creature_items WHERE game_id = '${gid}' AND creature_id = ${id} AND entry_id = '${e}'`)[0].n;
  const creature = (entry, x, y, hearts) => { d1(state, `INSERT INTO creatures (game_id, entry_id, x, y, z, hearts, appeared_day) VALUES ('${gid}', '${entry}', ${x}, ${y}, 0, ${hearts}, 1)`); return d1(state, `SELECT MAX(id) AS id FROM creatures`)[0].id; };
  const row = (id) => d1(state, `SELECT hearts, gone_day FROM creatures WHERE id = ${id}`)[0];
  const lines = (...kinds) => d1(state, `SELECT kind, text FROM events WHERE game_id = '${gid}' AND kind IN (${kinds.map((k) => `'${k}'`).join(",")}) ORDER BY id`);
  const nEvents = () => d1(state, `SELECT COUNT(*) AS n FROM events WHERE game_id = '${gid}'`)[0].n;
  const nMoves = () => d1(state, `SELECT COUNT(*) AS n FROM creature_item_moves WHERE game_id = '${gid}'`)[0].n;
  const give = (who, id, entry = "I1") => who.post("/hunted/api/give-creature", { creature: id, entry });
  const boardOf = async (id) => (await ana.get("/hunted/api/board")).data.creatures.find((c) => c.id === id);

  // The scene: Ana at (0,0) with two Flowers. The Moth (neutral, 2 hearts) is next to her at (1,0), a Blob (hostile, 3 hearts) at (-1,0), a Blob with 1 heart at (0,1), a far Blob at (5,5).
  put("Ana", 0, 0); put("Bo", 3, 3); put("Cy", 8, 8); put("Dee", 9, 9); setFlowers("Ana", 2);
  const moth = creature("C2", 1, 0, 2), blob = creature("C1", -1, 0, 3), weak = creature("C1", 0, 1, 1), far = creature("C1", 5, 5, 3);

  console.log("nothing is held; the day's answer offers the Flower to creatures, never the Pebble");
  const d0 = (await ana.get("/hunted/api/day")).data;
  const b0 = (await ana.get("/hunted/api/board")).data;
  check("api/board: every creature's items is []", b0.creatures.length === 4 && b0.creatures.every((c) => Array.isArray(c.items) && c.items.length === 0), J(b0.creatures.map((c) => c.items)));
  check("api/day: you.give_creature has the Flower for every creature, allowed next to Ana with rule 707 and refused (with the reason) for the far Blob; no cell for the Pebble (no rule is about it)",
    d0.you.give_creature[moth].I1.allowed === true && d0.you.give_creature[moth].I1.rule === 707 && d0.you.give_creature[moth].I1.name === "Flower"
    && d0.you.give_creature[far].I1.allowed === false && d0.you.give_creature[far].I1.reason === "You need to be next to it (707.1)." && d0.you.give_creature[far].I1.rule === 707
    && Object.values(d0.you.give_creature).every((c) => !("I2" in c)), J(d0.you.give_creature));

  console.log("a neutral creature keeps the Flower");
  const notices = () => d1(state, `SELECT COUNT(*) AS n FROM notifications WHERE game_id = '${gid}'`)[0].n, notes0 = notices();
  const ok = await give(ana, moth);
  check("Ana gives the Moth a Flower: 200; Ana holds 1, the Moth holds 1; one 'give' row naming rule 707 and day 3", ok.status === 200 && ok.data.ok && held("Ana") === 1 && holds(moth) === 1 && nMoves() === 1
    && J(d1(state, "SELECT kind, rule, day, from_player_id FROM creature_item_moves")[0]) === J({ kind: "give", rule: 707, day: 3, from_player_id: pid("Ana") }), ok.text);
  const mc = await boardOf(moth);
  check("api/board: the Moth's items is [{entry: I1, name: Flower, count: 1, acquired: 706}], its hearts are untouched, and it is still on the board", J(mc.items) === J([{ entry: "I1", name: "Flower", count: 1, acquired: "706" }]) && mc.hearts === 2);
  check("History has one line, 'Ana (Teal) gave Moth a Flower.', and no eat line; nobody is notified (a creature has no inbox)", J(lines("creature_given", "creature_ate", "creature_hurt", "creature_died")) === J([{ kind: "creature_given", text: "Ana (Teal) gave Moth a Flower." }])
    && notices() === notes0);
  const dayAfter = (await ana.get("/hunted/api/day")).data;
  check("giving to a creature does not use Ana's once-a-day give to a player (ctx.turn.given is unchanged): she may still give Bo a Flower, and her move is not used", dayAfter.you.give_item.cobalt.I1.allowed === true && dayAfter.you.can.move.allowed === true, J(dayAfter.you.give_item));

  console.log("a hostile creature eats it and loses a heart");
  const before = nEvents();
  const eaten = await give(ana, blob);
  check("Ana gives the Blob (3 hearts) her last Flower: 200; Ana holds 0, the Blob holds 0 (it ate it) and has 2 hearts, and is still on the board", eaten.status === 200 && held("Ana") === 0 && holds(blob) === 0 && row(blob).hearts === 2 && row(blob).gone_day === null, eaten.text);
  check("three History lines in order: gave, ate, lost 1 heart", J(lines("creature_given", "creature_ate", "creature_hurt", "creature_died").slice(1)) === J([
    { kind: "creature_given", text: "Ana (Teal) gave Blob a Flower." }, { kind: "creature_ate", text: "Blob ate the Flower." }, { kind: "creature_hurt", text: "Blob lost 1 heart and has 2 left." }]) && nEvents() - before === 3, J(lines("creature_given", "creature_ate", "creature_hurt")));
  check("the moves: a give (rule 707) then an eat (no rule number: an afterAction effect is not tagged); the Blob's holding is back to 0, never negative",
    J(d1(state, `SELECT kind, rule FROM creature_item_moves WHERE creature_id = ${blob} ORDER BY id`)) === J([{ kind: "give", rule: 707 }, { kind: "eat", rule: null }]) && d1(state, `SELECT COUNT(*) AS n FROM creature_items WHERE count < 0`)[0].n === 0);
  check("api/board: the Blob shows hearts 2 and holds nothing", (await boardOf(blob)).hearts === 2 && (await boardOf(blob)).items.length === 0);

  console.log("a hostile creature at 1 heart dies and leaves the board");
  setFlowers("Ana", 1);
  const dies = await give(ana, weak);
  check("Ana gives the 1-heart Blob a Flower: 200; hearts 0, gone_day = 3 (the game's day), it holds nothing, it is gone from api/board", dies.status === 200 && row(weak).hearts === 0 && row(weak).gone_day === 3 && holds(weak) === 0 && !(await boardOf(weak)), dies.text);
  check("History: gave, ate, 'lost 1 heart and has 0 left.', then 'Blob died.'", J(lines("creature_given", "creature_ate", "creature_hurt", "creature_died").slice(-4).map((l) => l.text)) === J(["Ana (Teal) gave Blob a Flower.", "Blob ate the Flower.", "Blob lost 1 heart and has 0 left.", "Blob died."]), J(lines("creature_hurt", "creature_died")));
  const gone = await give(ana, weak);
  check("a creature that left the board is 404 'No such creature.' and writes nothing", gone.status === 404 && gone.data.error === "No such creature." && held("Ana") === 0);

  console.log("refusals write nothing");
  setFlowers("Ana", 1);
  const e0 = nEvents(), m0 = nMoves();
  const notNear = await give(ana, far);
  check("not next to it: 409 with the rule's reason; Ana still holds 1, the far Blob holds 0 and has 3 hearts, no event, no move", notNear.status === 409 && notNear.data.error === "You need to be next to it (707.1)." && held("Ana") === 1 && holds(far) === 0 && row(far).hearts === 3 && nEvents() === e0 && nMoves() === m0, notNear.text);
  const pebble = await give(ana, moth, "I2"), creatureAsItem = await give(ana, moth, "C1"), nope = await give(ana, moth, "I9"), nobody = await give(ana, 99999), junk = await ana.post("/hunted/api/give-creature", { creature: "x", entry: "I1" });
  check("negative control: the Pebble, which no rule is about, is 409 'No rule lets you give that.'; a creature entry and an unknown entry are 404 'No such item.'; an unknown creature is 404; a body without a creature is 400",
    pebble.status === 409 && pebble.data.error === "No rule lets you give that." && creatureAsItem.status === 404 && nope.status === 404 && creatureAsItem.data.error === "No such item." && nobody.status === 404 && junk.status === 400 && nEvents() === e0 && nMoves() === m0, J([pebble.text, creatureAsItem.text, nope.text, nobody.text, junk.text]));
  const noFlower = await give(bo, creature("C1", 4, 3, 3));
  check("a giver with no Flower: 409 'You have no Flower.', nothing written", noFlower.status === 409 && noFlower.data.error === "You have no Flower." && nEvents() === e0 && nMoves() === m0, noFlower.text);
  setFlowers("Dee", 1); put("Dee", 0, -1); const deeMoth = creature("C2", 1, -1, 2);
  d1(state, `UPDATE players SET hearts = 0, dead_day = 2 WHERE game_id = '${gid}' AND display_name = 'Dee'`);
  const fromDead = await give(dee, deeMoth), deeDay = (await dee.get("/hunted/api/day")).data;
  check("a dead giver is refused by rule 202 (every action asks it first): 403, and sees no Give cells (give_creature is null)", fromDead.status === 403 && /dead/.test(fromDead.data.error) && deeDay.you.give_creature === null && holds(deeMoth) === 0 && held("Dee") === 1, fromDead.text);
  d1(state, `UPDATE players SET dead_day = 1, ghost_day = 2 WHERE game_id = '${gid}' AND display_name = 'Dee'`);
  const fromGhost = await give(dee, deeMoth), ghostDay = (await dee.get("/hunted/api/day")).data;
  check("a Ghost is refused by the fixture rule (707 says a living player): 403, and the day's answer still asks the rules for a Ghost: each cell is disabled with that reason (a game whose rule lets a Ghost give would show it enabled)",
    fromGhost.status === 403 && /living player/.test(fromGhost.data.error) && holds(deeMoth) === 0 && ghostDay.you.give_creature && ghostDay.you.give_creature[deeMoth].I1.allowed === false && /living player/.test(ghostDay.you.give_creature[deeMoth].I1.reason), fromGhost.text + J(ghostDay.you.give_creature));
  d1(state, `UPDATE players SET hearts = 3, dead_day = NULL, ghost_day = NULL WHERE game_id = '${gid}' AND display_name = 'Dee'`);
  const anon = await fetch(`${A}/hunted/api/give-creature`, { method: "POST", headers: { "content-type": "application/json" }, body: J({ creature: moth, entry: "I1" }) });
  check("signed out: 401", anon.status === 401);

  console.log("two gives racing for one holding: one batch wins");
  setFlowers("Ana", 1);
  const m1 = creature("C2", 1, 1, 2), before1 = holds(m1) + holds(moth);
  const race = await Promise.all([give(ana, m1), give(ana, moth)]);
  check("two gives of Ana's last Flower to two neutral creatures at once: exactly one 200 and one 409 (the loser is refused by the rules' own check or by the batch guard, 'The board changed under you.'); Ana holds 0 and the creatures hold one more in all",
    race.filter((r) => r.status === 200).length === 1 && race.filter((r) => r.status === 409).length === 1 && held("Ana") === 0 && holds(m1) + holds(moth) === before1 + 1, race.map((r) => r.status + " " + r.text).join(" | "));
  setFlowers("Ana", 2);
  const hostile = creature("C1", -1, 1, 3), evBefore = lines("creature_hurt").length, ateBefore = lines("creature_ate").length;
  const race2 = await Promise.all([give(ana, hostile), give(ana, hostile)]);
  const wins2 = race2.filter((r) => r.status === 200).length, ates = () => lines("creature_ate").length;
  check("two gives to one hostile Blob at once: whatever order they land in, the books agree with the number that landed (each landed give cost Ana one Flower, the Blob one heart, and left one ate line and one hurt line), and nothing is below 0",
    wins2 >= 1 && race2.every((r) => r.status === 200 || r.status === 409) && row(hostile).hearts === 3 - wins2 && held("Ana") === 2 - wins2 && holds(hostile) === 0 && lines("creature_hurt").length === evBefore + wins2 && ates() === ateBefore + wins2, race2.map((r) => r.status + " " + r.text).join(" | "));
  let threw = "";
  try { d1(state, `UPDATE creature_items SET count = -1 WHERE game_id = '${gid}' AND creature_id = ${moth}`); } catch (e) { threw = String(e.message || e); }
  check("the table refuses a negative count outright (CHECK), whatever writes it", /CHECK constraint failed/i.test(threw) && holds(moth) >= 0, threw);

  console.log("the day's gates");
  setFlowers("Cy", 1); put("Cy", 6, 5);   // next to the far Blob
  const end = await cy.post("/hunted/api/end-turn", {});
  const afterEnd = await give(cy, far), cyDay = (await cy.get("/hunted/api/day")).data;
  check("after End turn a give is refused 'Your turn has ended for today.' (202.4), and every Give shows that reason", end.status === 200 && afterEnd.status === 409 && afterEnd.data.error === "Your turn has ended for today." && holds(far) === 0 && Object.values(cyDay.you.give_creature).every((c) => c.I1.allowed === false && c.I1.reason === "Your turn has ended for today."), afterEnd.text);
  setFlowers("Ana", 1);
  const evLock = nEvents();
  setClock("2026-03-09T08:00:30.000Z");   // past the day's end, before the cron has locked it: the clock itself is the lock (107.1)
  const locked = await give(ana, moth);
  check("during the midnight lock a give is refused 423 and writes nothing", locked.status === 423 && nEvents() === evLock && held("Ana") === 1, locked.text);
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
