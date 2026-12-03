// Two engine powers for Rickshaw's W18 Ancient Toad (capabilities `private-card` and `visits`; no migration): a real `wrangler dev` on a throwaway LOCAL D1 with the fixture game `visited`.
// Its rule 713 (a TEST FIXTURE, not a rule of any real game): a living player who moves onto the secret tile 2N 2E is shown a card privately; the third find after the Toad was made gives 10 points once;
// each night the first living player gets a card too. Run: node tests/private-card-visits.mjs
import { readFileSync } from "node:fs";
import { ROOT, client, createGame, d1, freePort, join, migrate, newState, startRulesStub, startServer } from "./lib.mjs";
import { effects, validateEffect, APPLIED_EFFECTS, NIGHT_EFFECTS } from "../src/engine/hooks.js";
import { applyBoard } from "../src/engine/board-night.js";
import { visitDays } from "../src/engine/capabilities/visits.js";
import { makeCtx } from "../src/engine/testing.js";

let pass = 0, fail = 0;
const check = (name, ok, detail = "") => { if (ok) { pass++; console.log(`  ok    ${name}`); } else { fail++; console.log(`  FAIL  ${name}${detail ? "  -> " + detail : ""}`); } };
const J = JSON.stringify;

console.log("the pure parts");
check("showCard validates a player, a catalog entry and 1 to 600 characters; it is an afterAction and a night effect",
  validateEffect(effects.showCard("a", "C3", "words")) === null && validateEffect(effects.showCard("a", "C3", "")) !== null && validateEffect(effects.showCard("a", "C3", "x".repeat(601))) !== null
  && validateEffect(effects.showCard("a", "", "w")) !== null && validateEffect({ type: "showCard", entry: "C3", text: "w" }) !== null && APPLIED_EFFECTS.includes("showCard") && NIGHT_EFFECTS.includes("showCard"), J(effects.showCard("a", "C3", "w")));
check("ctx.visitsTo lists the days of a player's own moves onto a tile, in order, once per move (two on one day: the day twice); another player's or another tile's do not count",
  J(makeCtx({ visits: [{ player: "a", x: 1, y: 1, z: 0, day: 2 }, { player: "b", x: 1, y: 1, z: 0, day: 2 }, { player: "a", x: 0, y: 1, z: 0, day: 3 }, { player: "a", x: 1, y: 1, z: 0, day: 4 }, { player: "a", x: 1, y: 1, z: 0, day: 4 }] }).visitsTo("a", { x: 1, y: 1 })) === J([2, 4, 4])
  && makeCtx().visitsTo("a", { x: 1, y: 1 }).length === 0 && visitDays(undefined, "a", { x: 0, y: 0 }).length === 0 && (() => { try { makeCtx().visitsTo("a", "2N 2E"); return false; } catch { return true; } })());
check("ctx.catalog carries the day an entry was made (null for a starter)", makeCtx({ catalog: [{ id: "C3", kind: "creature", name: "Toad", madeBy: "W30", day: 9, attrs: {} }, { id: "C1", kind: "creature", name: "Blob", attrs: {} }] }).catalog.map((e) => e.day).join() === "9,");

console.log("the server path");
const state = newState();
let srv, stub;
try {
  migrate(state);
  stub = await startRulesStub(await freePort(), { "/busterbenson/visited/main/RULES.md": readFileSync(ROOT + "/tests/fixtures/games/visited/RULES.md", "utf8") });
  const g = await createGame(state, { slug: "visited", name: "Visited", max: 6, rulesBase: stub.base, repo: "busterbenson/visited" });
  d1(state, "CREATE TABLE IF NOT EXISTS dev_controls (key TEXT PRIMARY KEY, value TEXT)");
  const setClock = (iso) => d1(state, `INSERT INTO dev_controls (key, value) VALUES ('clock', '${iso}') ON CONFLICT (key) DO UPDATE SET value = excluded.value`);
  setClock("2026-03-08T19:00:00.000Z");
  const port = await freePort();
  srv = await startServer(state, port, ["DEV_MODE=1", `SITE_URL=http://127.0.0.1:${port}`, `RULES_BASE_URL=${stub.base}`, "RNG_SEED=fixed:0.5"]);
  const A = srv.base;
  const gid = d1(state, "SELECT id FROM games WHERE slug = 'visited'")[0].id;
  const ana = await join(A, "visited", g.code, { email: "ana@example.com", name: "Ana", color: "teal" });
  const bo = await join(A, "visited", g.code, { email: "bo@example.com", name: "Bo", color: "cobalt" });
  const cy = await join(A, "visited", g.code, { email: "cy@example.com", name: "Cy", color: "jade" });
  d1(state, `UPDATE games SET status = 'playing' WHERE id = '${gid}'`);
  await client(A).get("/visited/api/day");   // opens day 1
  const pid = (n) => d1(state, `SELECT id FROM players WHERE game_id = '${gid}' AND display_name = '${n}'`)[0].id;
  const put = (n, x, y) => d1(state, `UPDATE players SET x = ${x}, y = ${y}, z = 0 WHERE game_id = '${gid}' AND display_name = '${n}'`);
  const score = (n) => d1(state, `SELECT score FROM players WHERE game_id = '${gid}' AND display_name = '${n}'`)[0].score;
  const mv = (c, x, y) => c.post("/visited/api/action", { kind: "move", x, y, z: 0 });
  const cron = async () => { const r = await fetch(`${A}/__scheduled?cron=*/5+*+*+*+*`, { signal: AbortSignal.timeout(30000) }); await r.text(); return r.status; };
  const cards = async (c) => ((await c.get("/visited/api/notifications")).data?.notifications ?? []).filter((n) => n.kind === "card");
  const events = (kind) => d1(state, `SELECT text, args, template, player_id, day FROM events WHERE game_id = '${gid}' AND kind = '${kind}' ORDER BY id`);
  const pointsLines = () => events("points").filter((l) => /found the Toad/.test(l.text));
  const tiles = new Set(d1(state, `SELECT x, y FROM tiles WHERE game_id = '${gid}' AND z = 0`).map((t) => t.x + "," + t.y));
  check("the secret tile 2N 2E (1, 1) and the tile beside it are charted", tiles.has("1,1") && tiles.has("0,1"), String(tiles.size));
  // Backfill: Cy has two old-format lines (written before this change: no template, no args), day 0 (before the Toad) and day 1; Ana has one on day 1. Bo has none.
  put("Ana", 0, 1); put("Bo", 0, 0); put("Cy", 3, 3);   // each beside the secret tile (1, 1)
  d1(state, `INSERT INTO events (game_id, kind, text, created_at, day, phase, player_id) VALUES ('${gid}', 'piece_moved', 'Ana (Teal) moved to 2N 2E.', '2026-03-01T00:00:00Z', 1, 'day', '${pid("Ana")}'), ('${gid}', 'piece_moved', 'Bo (Cobalt) moved to 2N 2E.', '2026-03-01T00:00:00Z', 0, 'day', '${pid("Bo")}'), ('${gid}', 'piece_moved', 'Cy (Jade) moved to 2N 2E.', '2026-03-01T00:00:00Z', 0, 'day', '${pid("Cy")}'), ('${gid}', 'piece_moved', 'Cy (Jade) moved to 2N 2E.', '2026-03-01T00:00:00Z', 1, 'day', '${pid("Cy")}'), ('${gid}', 'piece_moved', 'Ana (Teal) was moved to 2N 2E (shoved).', '2026-03-01T00:00:00Z', 1, 'night', '${pid("Ana")}')`);
  d1(state, `UPDATE events SET template = 'moved' WHERE text LIKE '%was moved to%'`);

  console.log("day 1: a move onto the secret tile");
  const m0 = await mv(bo, -1, 0);   // a move elsewhere: no card, no points
  check("a move to another tile: 200 and no card for Bo", m0.status === 200 && (await cards(bo)).length === 0, m0.text);
  const m1 = await mv(ana, 1, 1);
  check("Ana moves onto the secret tile: 200", m1.status === 200, m1.text);
  const aCards = await cards(ana);
  check("Ana has exactly one card in her notifications: the entry's name, then the limerick", aCards.length === 1 && /^Toad\nA toad on a tile sat still,/.test(aCards[0].body), J(aCards));
  check("Bo and Cy see no card; a visitor with no session gets 401 and no body", (await cards(bo)).length === 0 && (await cards(cy)).length === 0 && (await client(A).get("/visited/api/notifications")).status === 401);
  const row = d1(state, `SELECT player_id, game_id, body FROM notifications WHERE kind = 'card'`);
  check("the card is stored once, for Ana only", row.length === 1 && row[0].player_id === pid("Ana"));
  const everything = J([events("piece_moved"), d1(state, `SELECT kind, text, args FROM events WHERE game_id = '${gid}'`), (await ana.get("/visited/api/history?days=30")).data, (await bo.get("/visited/api/history?days=30")).data, (await bo.get("/visited/api/board")).data, (await bo.get("/visited/api/game")).data]);
  check("nothing public carries the card: no History line, History page, board or game data holds the limerick or says a card was shown (the move's own 'moved to' line is every move's)",
    !/sat still|night card|limerick|shown a card/i.test(everything), "");
  check("the move's own log line now carries its destination (template walked, args {to})", events("piece_moved").some((l) => l.template === "walked" && l.player_id === pid("Ana") && J(JSON.parse(l.args)) === J({ to: { x: 1, y: 1, z: 0 } })), J(events("piece_moved").filter((l) => l.template === "walked")));
  check("Ana's first find today is her 2nd (an old-format line on day 1 is read back; none on day 0): no points yet", score("Ana") === 0 && pointsLines().length === 0);

  console.log("the night: a card to the first living player");
  setClock("2026-03-09T07:00:05.000Z");
  await cron();
  const first = d1(state, `SELECT display_name FROM players WHERE game_id = '${gid}' ORDER BY rowid LIMIT 1`)[0].display_name;
  const nightCards = d1(state, `SELECT player_id, body FROM notifications WHERE game_id = '${gid}' AND kind = 'card' AND body LIKE '%A night card.%'`);
  check("the night's showCard wrote one private card, for the first living player", nightCards.length === 1 && nightCards[0].player_id === pid(first) && /^Toad\nA night card\.$/.test(nightCards[0].body), J(nightCards));
  check("and no History line says so", !events("points").some((l) => /night card/i.test(l.text)) && !d1(state, `SELECT text FROM events WHERE game_id = '${gid}' AND text LIKE '%night card%'`).length);
  await cron();
  check("a second cron writes no second night card", d1(state, `SELECT COUNT(*) AS n FROM notifications WHERE game_id = '${gid}' AND body LIKE '%A night card.%'`)[0].n === 1);

  console.log("day 2: the count crosses days");
  await ana.get("/visited/api/day");
  put("Ana", 0, 1);
  const m2 = await mv(ana, 1, 1);
  check("Ana moves onto the secret tile on day 2: 200", m2.status === 200, m2.text);
  check("her third find (day 1 old line, day 1 move, day 2 move; the Toad's day 0 is excluded) gives 10 points once, with one points line and a second card", score("Ana") === 10 && pointsLines().length === 1 && (await cards(ana)).length >= 2, J([score("Ana"), pointsLines(), (await cards(ana)).length]));
  put("Ana", 3, 4); put("Bo", 0, 1);
  const m3 = await mv(bo, 1, 1);
  check("Bo (one old line on day 0, before the Toad, plus this one) has 1 find: a card and no points", m3.status === 200 && score("Bo") === 0 && (await cards(bo)).length === 1, m3.text);
  put("Bo", 3, 5); put("Cy", 0, 1);
  const m4 = await mv(cy, 1, 1);
  check("Cy (old lines on day 0 and day 1, plus this one) has 2 finds: a card and no points; a shoved piece ('was moved to') is never a find", m4.status === 200 && score("Cy") === 0 && (await cards(cy)).length === 1 && score("Ana") === 10, m4.text);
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
