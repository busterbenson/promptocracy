// The Inventory Bar's saved order (rule 702.1; capability `site-panels`; migration 0041): a real `wrangler dev` on a throwaway LOCAL D1 with two fixture games. `striking` has the fixture rule 713 (a TEST FIXTURE):
// the Inventory Bar (W20) is on for a signed-in player. `hunted` has no panel rule: the control. POST /api/item-order saves the player's own arrangement; GET /api/panels carries it back on the bar's panel.
// Run: node tests/item-order.mjs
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
  const port = await freePort();
  srv = await startServer(state, port, ["DEV_MODE=1", `SITE_URL=http://127.0.0.1:${port}`, `RULES_BASE_URL=${stub.base}`]);
  const A = srv.base;
  const gid = d1(state, "SELECT id FROM games WHERE slug = 'striking'")[0].id, hid = d1(state, "SELECT id FROM games WHERE slug = 'hunted'")[0].id;
  const ana = await join(A, "striking", g.code, { email: "ana@example.com", name: "Ana", color: "teal" });
  const bo = await join(A, "striking", g.code, { email: "bo@example.com", name: "Bo", color: "cobalt" });
  const hAna = await join(A, "hunted", h.code, { email: "ana@example.com", name: "Ana", color: "teal" });
  // a day whose clock has run out (the midnight lock is on by the clock): saving an order is not a game action
  d1(state, [`UPDATE games SET status = 'playing', day = 6, phase = 'open' WHERE id IN ('${gid}', '${hid}')`,
    `INSERT INTO days (game_id, n, starts_at, ends_at, status, electorate) VALUES ('${gid}', 6, '2000-01-01T00:00:00.000Z', '2000-01-02T00:00:00.000Z', 'open', 2)`].join("; "));
  const bar = async (who, slug = "striking") => (await who.get(`/${slug}/api/panels`)).data.panels.find((p) => p.panel === "inventory-bar");
  const save = (who, order, slug = "striking") => who.post(`/${slug}/api/item-order`, order === undefined ? {} : { order });
  const rows = () => d1(state, `SELECT COUNT(*) AS n FROM player_item_order WHERE game_id = '${gid}'`)[0].n;

  console.log("the bar's panel");
  const b0 = await bar(ana);
  check("a signed-in player has the Inventory Bar panel, named by its feature, from rule 713, with an empty order", J(b0) === J({ panel: "inventory-bar", entry: { id: "F2", name: "Inventory Bar", art: null }, rule: 713, order: [] }), J(b0));
  const panels = (await ana.get("/striking/api/panels")).data.panels.map((p) => p.panel);
  check("both panels of the fixture game come, the Day Info Card (rule 711) and the bar (rule 713)", J(panels) === J(["day-info-card", "inventory-bar"]), J(panels));
  check("the day is locked by the clock (so the next checks prove a save is not stopped by the midnight lock)", (await ana.get("/striking/api/day")).data.locked === true);

  console.log("saving an order");
  const r1 = await save(ana, ["I2", "I1"]);
  check("Ana saves Pebble then Flower while the day is locked: 200 and the order back; one row", r1.status === 200 && J(r1.data) === J({ order: ["I2", "I1"] }) && rows() === 1, J(r1));
  check("the panel now carries her order; Bo's is still empty (an order is a player's own)", J((await bar(ana)).order) === J(["I2", "I1"]) && J((await bar(bo)).order) === "[]");
  const r2 = await save(ana, ["I1"]);
  check("a second save replaces the first: still one row, the new order", r2.status === 200 && J((await bar(ana)).order) === J(["I1"]) && rows() === 1);
  const r3 = await save(bo, ["I1", "I2"]);
  check("Bo's save is his own row; Ana's order is untouched", r3.status === 200 && rows() === 2 && J((await bar(ana)).order) === J(["I1"]) && J((await bar(bo)).order) === J(["I1", "I2"]));
  check("an empty order is allowed (the player put nothing in an order)", (await save(ana, [])).status === 200 && J((await bar(ana)).order) === "[]");
  const nHistory = d1(state, `SELECT COUNT(*) AS n FROM events WHERE game_id = '${gid}'`)[0].n;
  await save(ana, ["I2", "I1"]);
  check("a save writes no History line (it changes nothing in play)", d1(state, `SELECT COUNT(*) AS n FROM events WHERE game_id = '${gid}'`)[0].n === nHistory);

  console.log("what is refused, with nothing written");
  const before = J(d1(state, "SELECT * FROM player_item_order ORDER BY player_id"));
  const anon = await fetch(`${A}/striking/api/item-order`, { method: "POST", headers: { "content-type": "application/json" }, body: J({ order: ["I1"] }) });
  check("signed out: 401", anon.status === 401);
  const refusals = [[undefined, 400, "no order"], ["I1", 400, "not a list"], [[1], 400, "a number"], [["I1", "I1"], 400, "a repeat"], [["I9"], 400, "an id that is not an item"], [["C1"], 400, "a creature, not an item"], [["F2"], 400, "a feature, not an item"],
    [Array.from({ length: 101 }, (_, i) => `I${i}`), 400, "over 100"], [[""], 400, "an empty id"], [["x".repeat(41)], 400, "an id over 40 characters"]];
  for (const [o, status, why] of refusals) { const r = await save(ana, o); check(`refused: ${why}`, r.status === status && typeof r.data.error === "string", J(r)); }
  const hr = await save(hAna, [], "hunted");
  check("a game whose rules show no bar: 409, nothing to arrange", hr.status === 409 && d1(state, `SELECT COUNT(*) AS n FROM player_item_order WHERE game_id = '${hid}'`)[0].n === 0, J(hr));
  check("nothing was written by any refused save", J(d1(state, "SELECT * FROM player_item_order ORDER BY player_id")) === before);
  check("the page's other reads are unchanged: /api/panels for the control game has no bar", (await hAna.get("/hunted/api/panels")).data.panels.length === 0);
} finally {
  await srv?.stop();
  await stub?.stop();
}
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
