// The DIY Spellbook's powers on a real server (rule 704.1; capabilities first-finder, item-names, item-spells, item-pass; migration 0035): a real `wrangler dev` on a throwaway LOCAL D1 with the fixture game `spellbound`.
// Its rule 713 (a TEST FIXTURE, not a rule of any real game): the Spellbook (W15) goes at night to a random living player (its first finder), who may name it once; a living holder writes a spell; at night the book passes
// to another living player (never the writer or the first finder) and the spell lands on them. Nights are run by the scheduled cron on a stepped clock. Run: node tests/spellbook-server.mjs
import { readFileSync } from "node:fs";
import { ROOT, client, createGame, d1, freePort, join, migrate, newState, startRulesStub, startServer } from "./lib.mjs";

let pass = 0, fail = 0;
const check = (name, ok, detail = "") => { if (ok) { pass++; console.log(`  ok    ${name}`); } else { fail++; console.log(`  FAIL  ${name}${detail ? "  -> " + detail : ""}`); } };
const J = JSON.stringify;
const state = newState();
let srv, stub;
try {
  migrate(state);
  stub = await startRulesStub(await freePort(), { "/busterbenson/spellbound/main/RULES.md": readFileSync(ROOT + "/tests/fixtures/games/spellbound/RULES.md", "utf8") });
  const g = await createGame(state, { slug: "spellbound", name: "Spellbound", max: 6, rulesBase: stub.base, repo: "busterbenson/spellbound" });
  d1(state, "CREATE TABLE IF NOT EXISTS dev_controls (key TEXT PRIMARY KEY, value TEXT)");
  const setClock = (iso) => d1(state, `INSERT INTO dev_controls (key, value) VALUES ('clock', '${iso}') ON CONFLICT (key) DO UPDATE SET value = excluded.value`);
  setClock("2026-03-08T19:00:00.000Z");
  srv = await startServer(state, await freePort(), ["DEV_MODE=1", "SITE_URL=http://spellbound.test", `RULES_BASE_URL=${stub.base}`, "RNG_SEED=spellbook-test"]);
  const A = srv.base, S = "spellbound";
  const gid = d1(state, "SELECT id FROM games WHERE slug = 'spellbound'")[0].id;
  const who = { Ana: await join(A, S, g.code, { email: "ana@example.com", name: "Ana", color: "teal" }), Bo: await join(A, S, g.code, { email: "bo@example.com", name: "Bo", color: "cobalt" }),
    Cy: await join(A, S, g.code, { email: "cy@example.com", name: "Cy", color: "jade" }), Dee: await join(A, S, g.code, { email: "dee@example.com", name: "Dee", color: "vermilion" }) };
  const names = Object.keys(who);
  const pid = (n) => d1(state, `SELECT id FROM players WHERE game_id = '${gid}' AND display_name = '${n}'`)[0].id;
  const nameOf = (id) => d1(state, `SELECT display_name FROM players WHERE game_id = '${gid}' AND id = '${id}'`)[0].display_name;
  const heldBy = (e = "I2") => d1(state, `SELECT p.display_name AS n FROM player_items i JOIN players p ON p.game_id = i.game_id AND p.id = i.player_id WHERE i.game_id = '${gid}' AND i.entry_id = '${e}' AND i.count > 0`).map((r) => r.n);
  const score = (n) => d1(state, `SELECT score FROM players WHERE id = '${pid(n)}'`)[0].score;
  const events = (kind) => d1(state, `SELECT text, phase, day, night_seq FROM events WHERE game_id = '${gid}' AND kind = '${kind}' ORDER BY id`);
  const moves = (kind) => d1(state, `SELECT kind, player_id, from_player_id, rule, day FROM item_moves WHERE game_id = '${gid}' AND entry_id = 'I2' AND kind = '${kind}' ORDER BY id`);
  const cron = async () => { const r = await fetch(`${A}/__scheduled?cron=*/5+*+*+*+*`, { signal: AbortSignal.timeout(30000) }); await r.text(); return r.status; };
  const gameRow = () => d1(state, `SELECT day, phase FROM games WHERE id = '${gid}'`)[0];
  const post = (n, path, body) => who[n].post(`/${S}/api/${path}`, body);
  const item = async (n, id = "I2") => (await who[n].get(`/${S}/api/items/${id}`)).data;

  d1(state, `UPDATE games SET status = 'playing' WHERE id = '${gid}'`);
  await client(A).get(`/${S}/api/day`);
  console.log("night 1: the book goes to a random living player: its first finder");
  setClock("2026-03-09T07:00:05.000Z");
  await cron(); await cron();
  const first = heldBy();
  check("exactly one player holds the book, by one grant; the day moved on", first.length === 1 && moves("grant").length === 1 && gameRow().day === 2 && gameRow().phase === "open", J([first, gameRow()]));
  const F = first[0], others = names.filter((n) => n !== F);
  const fi = await item(F), oi = await item(others[0]);
  check("the card facts name the first finder (derived from the first grant: no new column) and what the finder may do", fi.first_finder.name === F && fi.you.holds && fi.you.can_name.allowed === true && fi.you.can_spell.allowed === true && fi.name === null, J(fi));
  check("a player who doesn't hold it can do neither, and is told why", oi.you.holds === false && oi.you.can_name.allowed === false && /hold/.test(oi.you.can_name.reason) && oi.you.can_spell.allowed === false && oi.you.spell === null && oi.first_finder.name === F, J(oi));
  check("an item the rules say nothing about has no controls (the Flower)", (await item(F, "I1")).you.can_name !== undefined && (await item(F, "I1")).you.can_name.allowed === false);

  console.log("naming it");
  const bad = [await post(F, "name-item", { entry: "I2", name: "   " }), await post(F, "name-item", { entry: "I2", name: "x".repeat(41) }), await post(F, "name-item", { entry: "I2" }), await post(F, "name-item", { name: "No item" }),
    await post(F, "name-item", { entry: "I9", name: "Ghost" }), await post(F, "name-item", { entry: "I1", name: "Flowerpot" }), await client(A).post(`/${S}/api/name-item`, { entry: "I2", name: "Anon" })];
  check("an empty name, 41 characters, no name, no item and a signed-out visitor are refused (400, 400, 400, 400, 401); an unknown item is 404; the Flower (no rule lets it be named) is 409", J(bad.map((r) => r.status)) === "[400,400,400,400,404,409,401]", J(bad.map((r) => r.status)));
  check("(and nothing was named by the refused ones)", d1(state, "SELECT COUNT(*) AS n FROM item_names")[0].n === 0);
  const named = await post(F, "name-item", { entry: "I2", name: "  <b>Gus's</b>   Grimoire " });
  const row = d1(state, "SELECT name, named_by, day FROM item_names")[0];
  check("the first finder names it: the name is trimmed and its spaces folded, kept as typed (markup is escaped where it is shown, not stripped here)", named.status === 200 && row.name === "<b>Gus's</b> Grimoire" && row.named_by === pid(F) && row.day === 2, J([named.status, row, named.text]));
  check("History says who named what; the name is on the card and in api/game's Holds, with the item's own name beside it", events("item_named").length === 1 && /named the DIY Spellbook "<b>Gus's<\/b> Grimoire"\.$/.test(events("item_named")[0].text)
    && (await item(F)).name.given === "<b>Gus's</b> Grimoire" && (await item(F)).label === "<b>Gus's</b> Grimoire (DIY Spellbook)"
    && (await client(A).get(`/${S}/api/game`)).data.players.find((p) => p.name === F).items[0].name === "<b>Gus's</b> Grimoire (DIY Spellbook)", J(events("item_named")));
  const twice = await post(F, "name-item", { entry: "I2", name: "Again" });
  check("it can be named once: a second try is 409 and the name stays", twice.status === 409 && d1(state, "SELECT name FROM item_names")[0].name === "<b>Gus's</b> Grimoire" && (await item(F)).you.can_name.allowed === false);

  console.log("writing a spell");
  const notHolder = await post(others[0], "write-spell", { entry: "I2", name: "Hex", text: "words", effect: "heal" });
  check("a player who doesn't hold the book can't write (the rule says no: 403, the reason is the rule's)", notHolder.status === 403 && /holder/.test(notHolder.data.error) && d1(state, "SELECT COUNT(*) AS n FROM item_spells")[0].n === 0, notHolder.text);
  const w = (o) => post(F, "write-spell", { entry: "I2", name: "Hex", text: "May the Flowers stay put.", effect: "no_give", ...o });
  const refusals = [await w({ name: "" }), await w({ name: "n".repeat(41) }), await w({ text: "" }), await w({ text: "t".repeat(281) }), await w({ effect: "fireball" }), await w({ effect: undefined }), await post(F, "write-spell", { name: "x", text: "y", effect: "heal" })];
  check("an empty or too long name, empty or too long words, an effect that isn't on the menu and no item are 400s; nothing is stored", refusals.every((r) => r.status === 400) && d1(state, "SELECT COUNT(*) AS n FROM item_spells")[0].n === 0, J(refusals.map((r) => [r.status, r.data.error])));
  const ok = await w({});
  const sp = d1(state, "SELECT name, text, effect, written_day, target_id, cast_night FROM item_spells")[0];
  check("a holder the rule allows writes a spell: stored with its name, words and effect, waiting (no target, not cast)", ok.status === 200 && sp.name === "Hex" && sp.text === "May the Flowers stay put." && sp.effect === "no_give" && sp.target_id === null && sp.cast_night === null && sp.written_day === 2, J([ok.text, sp]));
  const again = await w({ name: "Another" });
  check("one spell at a time: a second is 409", again.status === 409 && d1(state, "SELECT COUNT(*) AS n FROM item_spells")[0].n === 1);
  const mine = await item(F), theirs = await item(others[0]), me = (await who[F].get(`/${S}/api/me/items`)).data;
  check("the writer sees the spell on the card and in Your Stuff; nobody else sees any of it, and History has nothing yet", mine.you.spell.name === "Hex" && mine.you.can_spell.allowed === false && theirs.you.spell === null && J(theirs).indexOf("Flowers stay put") < 0
    && me.held[0].spell.name === "Hex" && me.held[0].name === "<b>Gus's</b> Grimoire (DIY Spellbook)" && events("spell_cast").length === 0, J(me.held));
  const dayRoute = await who[F].get(`/${S}/api/game`);
  check("the spell's words are in no public answer yet", J(dayRoute.data).indexOf("Flowers stay put") < 0);

  console.log("night 2: the night casts it and passes the book");
  setClock("2026-03-10T07:00:05.000Z");
  await cron(); await cron();
  const now = heldBy(), X = now[0];
  check("the book passed to exactly one other player: not its writer, and not its first finder (they are the same player here, so: not F)", now.length === 1 && X !== F, J(now));
  const mv = moves("move");
  check("it is logged in the item moves as a 'move' from the holder to the receiver, by rule 713, on day 2, and the day's gives never count it", mv.length === 1 && mv[0].player_id === pid(X) && mv[0].from_player_id === pid(F) && mv[0].rule === 713 && mv[0].day === 2 && d1(state, `SELECT COUNT(*) AS n FROM item_moves WHERE game_id = '${gid}' AND kind = 'give'`)[0].n === 0, J(mv));
  const passed = events("item_passed"), cast = events("spell_cast");
  check("History tells it in the night's order: '<F> passed a <Gus's Grimoire (DIY Spellbook)> to <X>.', then the spell's name, words, effect and where it landed",
    passed.length === 1 && passed[0].phase === "night" && passed[0].day === 2 && passed[0].text === `${F} (${["teal", "cobalt", "jade", "vermilion"][names.indexOf(F)].replace(/^./, (c) => c.toUpperCase())}) passed a <b>Gus's</b> Grimoire (DIY Spellbook) to ${X} (${["teal", "cobalt", "jade", "vermilion"][names.indexOf(X)].replace(/^./, (c) => c.toUpperCase())}).`
    && cast.length === 1 && cast[0].phase === "night" && cast[0].night_seq > passed[0].night_seq && cast[0].text.includes(`"Hex" (Can't give items for a round): May the Flowers stay put.`) && cast[0].text.endsWith(`It landed on ${X} (${["Teal", "Cobalt", "Jade", "Vermilion"][names.indexOf(X)]}).`), J([passed, cast]));
  const done = d1(state, "SELECT target_id, cast_night FROM item_spells")[0];
  check("the spell is marked cast, on X, on night 2; the card says nothing waits now", done.target_id === pid(X) && done.cast_night === 2 && (await item(X)).you.spell === null && (await item(F)).you.spell === null);
  await cron();
  check("a second cron on the same night changes nothing: still one pass, one cast, the book with X", heldBy().join() === X && moves("move").length === 1 && events("spell_cast").length === 1 && events("item_passed").length === 1);
  check("first finder is read from the FIRST grant: the book's move did not make X a finder, and F still is", (await item(X)).first_finder.name === F && (await post(X, "name-item", { entry: "I2", name: "Mine" })).status === 409);

  console.log("the spell's effect: no giving of Flowers for the day it opens");
  d1(state, `INSERT INTO player_items (game_id, player_id, entry_id, count) VALUES ('${gid}', '${pid(X)}', 'I1', 2)`);
  const colorOf = (n) => ["teal", "cobalt", "jade", "vermilion"][names.indexOf(n)];
  const target = names.find((n) => n !== X);
  const blocked = await post(X, "give-item", { player: colorOf(target), entry: "I1" });
  check("X, under the no-give spell, can't give a Flower: 409 with the rule's reason", blocked.status === 409 && /spell stops you giving/.test(blocked.data.error), blocked.text);
  const free = await post(target, "give-item", { player: colorOf(X), entry: "I1" });
  check("a player who isn't under the spell is not stopped by it (they just have no Flower: a different refusal)", free.status === 409 && !/spell/.test(free.data.error), free.text);

  console.log("night 3: a second spell on the book, +1 point; the first one is over");
  const w3 = await post(X, "write-spell", { entry: "I2", name: "Boon", text: "A little luck.", effect: "points_up" });
  check("X holds the book and the rules let them: they write the next spell", w3.status === 200);
  const before = Object.fromEntries(names.map((n) => [n, score(n)]));
  setClock("2026-03-11T07:00:05.000Z");
  await cron(); await cron();
  const Y = heldBy()[0];
  check("the book passed from X to Y, who is neither X nor the first finder F (so the choice was among the other two)", heldBy().length === 1 && Y !== X && Y !== F, J([X, Y, F]));
  const pts = events("points").filter((e) => e.phase === "night");
  check("Y got +1 point, at night, in History as '+1: a spell'; nobody else's score moved", score(Y) === before[Y] + 1 && names.filter((n) => n !== Y).every((n) => score(n) === before[n]) && pts.some((e) => e.text === "+1: a spell"), J([before, names.map(score), pts]));
  const back = await post(X, "give-item", { player: colorOf(target), entry: "I1" });
  check("the first spell is over: on day 4, X can give again (the answer is no longer the spell's)", !/spell stops/.test(back.data.error || ""), back.text);
  check("all in all: two 'move' rows, two spells cast, none waiting", moves("move").length === 2 && d1(state, "SELECT COUNT(*) AS n FROM item_spells WHERE cast_night IS NOT NULL")[0].n === 2 && d1(state, "SELECT COUNT(*) AS n FROM item_spells WHERE cast_night IS NULL")[0].n === 0);

  console.log("the midnight lock stops a write");
  setClock("2026-03-12T08:30:00.000Z");   // after day 4's end
  const late = await post(Y, "write-spell", { entry: "I2", name: "Late", text: "Too late.", effect: "heal" });
  check("a spell written while the night is processing is refused (423) and nothing is stored", late.status === 423 && d1(state, "SELECT COUNT(*) AS n FROM item_spells WHERE name = 'Late'")[0].n === 0, late.text);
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
