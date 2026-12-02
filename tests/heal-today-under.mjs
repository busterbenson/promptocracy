// Three engine powers for the "spirit audit" (capabilities `heal`, `today`, and the place-under option of `structures`; no migration): a real `wrangler dev` on a throwaway LOCAL D1 with the fixture game `warmed`.
// Its rules (TEST FIXTURES, not rules of any real game): 710 a move heals 1 heart and each night the weakest living player gets 2 back; 711 the first living player each day to give a Flower to a hostile creature gets 3 points
// (read from ctx.today); 712 each night a Shade is placed under the first living player's piece. Creatures are put on the board with direct INSERTs into the throwaway local D1 (nothing is posted). Run: node tests/heal-today-under.mjs
import { readFileSync } from "node:fs";
import { ROOT, client, createGame, d1, freePort, join, migrate, newState, startRulesStub, startServer } from "./lib.mjs";

let pass = 0, fail = 0;
const check = (name, ok, detail = "") => { if (ok) { pass++; console.log(`  ok    ${name}`); } else { fail++; console.log(`  FAIL  ${name}${detail ? "  -> " + detail : ""}`); } };
const J = JSON.stringify;
const state = newState();
let srv, stub;
try {
  migrate(state);
  stub = await startRulesStub(await freePort(), { "/busterbenson/warmed/main/RULES.md": readFileSync(ROOT + "/tests/fixtures/games/warmed/RULES.md", "utf8") });
  const g = await createGame(state, { slug: "warmed", name: "Warmed", max: 6, rulesBase: stub.base, repo: "busterbenson/warmed" });
  d1(state, "CREATE TABLE IF NOT EXISTS dev_controls (key TEXT PRIMARY KEY, value TEXT)");
  const setClock = (iso) => d1(state, `INSERT INTO dev_controls (key, value) VALUES ('clock', '${iso}') ON CONFLICT (key) DO UPDATE SET value = excluded.value`);
  setClock("2026-03-08T19:00:00.000Z");
  const port = await freePort();
  srv = await startServer(state, port, ["DEV_MODE=1", `SITE_URL=http://127.0.0.1:${port}`, `RULES_BASE_URL=${stub.base}`, "RNG_SEED=fixed:0.5"]);
  const A = srv.base;
  const gid = d1(state, "SELECT id FROM games WHERE slug = 'warmed'")[0].id;
  const ana = await join(A, "warmed", g.code, { email: "ana@example.com", name: "Ana", color: "teal" });
  const bo = await join(A, "warmed", g.code, { email: "bo@example.com", name: "Bo", color: "cobalt" });
  const cy = await join(A, "warmed", g.code, { email: "cy@example.com", name: "Cy", color: "jade" });
  const dee = await join(A, "warmed", g.code, { email: "dee@example.com", name: "Dee", color: "vermilion" });
  d1(state, `UPDATE games SET status = 'playing' WHERE id = '${gid}'`);
  await client(A).get("/warmed/api/day");   // opens day 1
  const pid = (n) => d1(state, `SELECT id FROM players WHERE game_id = '${gid}' AND display_name = '${n}'`)[0].id;
  const put = (n, x, y) => d1(state, `UPDATE players SET x = ${x}, y = ${y}, z = 0 WHERE game_id = '${gid}' AND display_name = '${n}'`);
  const at = (n) => d1(state, `SELECT x, y FROM players WHERE game_id = '${gid}' AND display_name = '${n}'`)[0];
  const hearts = (n) => d1(state, `SELECT hearts FROM players WHERE game_id = '${gid}' AND display_name = '${n}'`)[0].hearts;
  const setHearts = (n, h) => d1(state, `UPDATE players SET hearts = ${h} WHERE game_id = '${gid}' AND display_name = '${n}'`);
  const score = (n) => d1(state, `SELECT score FROM players WHERE game_id = '${gid}' AND display_name = '${n}'`)[0].score;
  const lines = (kind) => d1(state, `SELECT text, day, phase, player_id FROM events WHERE game_id = '${gid}' AND kind = '${kind}' ORDER BY id`);
  const mv = (c, x, y) => c.post("/warmed/api/action", { kind: "move", x, y, z: 0 });
  const cron = async () => { const r = await fetch(`${A}/__scheduled?cron=*/5+*+*+*+*`, { signal: AbortSignal.timeout(30000) }); await r.text(); return r.status; };
  const creature = (entry, x, y, h) => { d1(state, `INSERT INTO creatures (game_id, entry_id, x, y, z, hearts, appeared_day) VALUES ('${gid}', '${entry}', ${x}, ${y}, 0, ${h}, 1)`); return d1(state, `SELECT MAX(id) AS id FROM creatures WHERE game_id = '${gid}'`)[0].id; };
  const setFlowers = (n, c) => d1(state, `DELETE FROM player_items WHERE game_id = '${gid}' AND player_id = '${pid(n)}'; INSERT INTO player_items (game_id, player_id, entry_id, count) VALUES ('${gid}', '${pid(n)}', 'I1', ${c})`);
  const give = (c, id) => c.post("/warmed/api/give-creature", { creature: id, entry: "I1" });
  const tiles = new Set(d1(state, `SELECT x, y FROM tiles WHERE game_id = '${gid}' AND z = 0`).map((t) => t.x + "," + t.y));
  // Two adjacent charted tiles for each of Ana and Bo (a move of one tile, 504); Cy and Dee stand far from them and from each other, each beside a hostile Blob.
  const pairs = [...tiles].map((k) => k.split(",").map(Number)).filter(([x, y]) => tiles.has(`${x + 1},${y}`));
  check("the charted board has room for the moves", pairs.length >= 4, String(pairs.length));
  const [a0, b0] = [pairs[0], pairs.find(([x, y]) => Math.abs(x - pairs[0][0]) > 2 || Math.abs(y - pairs[0][1]) > 2)];
  put("Ana", a0[0], a0[1]); put("Bo", b0[0], b0[1]); put("Cy", 30, 30); put("Dee", -30, -30);

  console.log("heal after a move (capability heal): the move's own batch");
  setHearts("Ana", 2); setHearts("Bo", 3);
  const m1 = await mv(ana, a0[0] + 1, a0[1]);
  check("Ana (2 of 3 hearts) moves: 200, and she has 3 hearts", m1.status === 200 && at("Ana").x === a0[0] + 1 && hearts("Ana") === 3, m1.text);
  const h1 = lines("healed");
  check("History has one line, 'Ana got 1 heart back.' (day 1, phase day, Ana's)", h1.length === 1 && h1[0].text === "Ana got 1 heart back." && h1[0].day === 1 && h1[0].phase === "day" && h1[0].player_id === pid("Ana"), J(h1));
  const m2 = await mv(bo, b0[0] + 1, b0[1]);
  check("Bo (3 of 3) moves: 200, hearts stay 3 (never above the max), and no new line", m2.status === 200 && hearts("Bo") === 3 && lines("healed").length === 1, m2.text);

  console.log("ctx.today and points after an action (capability today): the first Flower to a hostile creature each day");
  const blobC = creature("C1", 31, 30, 3), blobD = creature("C1", -29, -30, 3), moth = creature("C2", 30, 31, 2);
  setFlowers("Cy", 2); setFlowers("Dee", 2);
  const [r1, r2] = await Promise.all([give(cy, blobC), give(dee, blobD)]);
  const total = score("Cy") + score("Dee");
  check("two players give two hostile Blobs a Flower at the same moment: exactly one gets 3 points, however the requests interleave (the other lands with none, or is refused 409 and gives nothing)",
    total === 3 && [r1, r2].every((r) => r.status === 200 || r.status === 409) && [r1, r2].some((r) => r.status === 200), J([r1.status, r2.status, score("Cy"), score("Dee")]));
  const pts = lines("points");
  check("History has one points line '+3: ...' on day 1, phase day, for the one who got them", pts.length === 1 && /^\+3: the first Flower to a hostile creature today/.test(pts[0].text) && pts[0].day === 1 && pts[0].phase === "day", J(pts));
  const winner = score("Cy") === 3 ? "Cy" : "Dee", loser = winner === "Cy" ? "Dee" : "Cy", loserC = winner === "Cy" ? dee : cy, loserBlob = winner === "Cy" ? blobD : blobC;
  const retry = [r1, r2].some((r) => r.status === 409) ? await give(loserC, loserBlob) : null;
  check("a later give to a hostile Blob the same day (the loser's retry) earns nothing: still 3 points in all and one points line", (retry ? retry.status === 200 : true) && score("Cy") + score("Dee") === 3 && lines("points").length === 1, J([retry?.status, score("Cy"), score("Dee")]));
  const day = (await cy.get("/warmed/api/day")).data;
  check("a give to a neutral Moth earns nothing either (not hostile)", await (async () => { setFlowers("Cy", 1); const r = await give(cy, moth); return r.status === 200 && score("Cy") + score("Dee") === 3; })(), J(day?.you?.give_creature ? Object.keys(day.you.give_creature) : null));

  console.log("the night: heal and place under a piece");
  d1(state, `UPDATE creatures SET gone_day = 1 WHERE game_id = '${gid}'`);   // nothing on the board to bite
  put("Cy", 30, 30); put("Dee", -30, -30);
  setHearts("Ana", 3); setHearts("Bo", 2); setHearts("Cy", 3); setHearts("Dee", 3);
  const first = d1(state, `SELECT id, display_name, x, y FROM players WHERE game_id = '${gid}'`)[0];
  setClock("2026-03-09T07:00:05.000Z");
  await cron();
  check("Bo (2 of 3, the weakest) was healed by the night: 3 hearts, never above the max, and the line says 1 heart (the rule asked for 2)", hearts("Bo") === 3 && lines("healed").some((l) => l.phase === "night" && /^Bo( \(\w+\))? got 1 heart back\.$/.test(l.text) && l.day === 1), J(lines("healed")));
  check("the other players' hearts are unchanged", hearts("Ana") === 3 && hearts("Cy") === 3 && hearts("Dee") === 3);
  const sh = d1(state, `SELECT entry_id, x, y, w, h, gone_day FROM structures WHERE game_id = '${gid}'`);
  check("a Shade (S1) was placed under the first living player's piece: one row, 1 by 1, on that player's tile", sh.length === 1 && sh[0].entry_id === "S1" && sh[0].w === 1 && sh[0].h === 1 && sh[0].x === first.x && sh[0].y === first.y && sh[0].gone_day === null, J([sh, first]));
  check("the piece is still on that tile (it was not moved), and the placement has its History line", at(first.display_name).x === first.x && at(first.display_name).y === first.y && lines("placed").some((l) => /^Shade was placed at /.test(l.text) && l.phase === "night"), J(lines("placed")));
  const board = (await ana.get("/warmed/api/board")).data;
  const PIECES = (b) => b.pieces ?? b.players ?? [];
  check("api/board lists the Shade and the piece on the same tile", board.structures.length === 1 && board.structures[0].at.x === first.x && board.structures[0].at.y === first.y && PIECES(board).some((p) => (p.at ?? p).x === first.x && (p.at ?? p).y === first.y), J([board.structures, Object.keys(board)]));
  await cron();
  check("a second cron changes nothing: one Shade, the same hearts", d1(state, `SELECT COUNT(*) AS n FROM structures WHERE game_id = '${gid}'`)[0].n === 1 && hearts("Bo") === 3 && lines("healed").filter((l) => l.phase === "night").length === 1);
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
