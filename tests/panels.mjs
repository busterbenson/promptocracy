// Site panels (rule 702.1; capability `site-panels`; Rickshaw's The Day Info Card, 405.1; no migration): a real `wrangler dev` on a throwaway LOCAL D1 with two fixture games. `striking` has the fixture rules 711 and 712
// (TEST FIXTURES, not rules of any real game): 711 turns on the Day Info Card for a signed-in player while the Day Info Card (W22) is in the catalog, with the Era number from ctx.era, the day and the rules active because of
// the moon; 712 makes a stand-in moon (full on even days) a condition. `hunted` has no rule for panels: the control. Run: node tests/panels.mjs
import { readFileSync } from "node:fs";
import { createPanels } from "../public/js/panels.js";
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
  const hAna = await join(A, "hunted", h.code, { email: "ana@example.com", name: "Ana", color: "teal" });
  d1(state, `UPDATE games SET status = 'playing', day = 6, phase = 'open' WHERE id IN ('${gid}', '${hid}')`);
  d1(state, `INSERT INTO eras (game_id, n, started_day) VALUES ('${gid}', 2, 3)`);
  const panels = async (who, slug = "striking") => (who ? await who.get(`/${slug}/api/panels`) : { status: (await fetch(`${A}/${slug}/api/panels`)).status, data: await (await fetch(`${A}/${slug}/api/panels`)).json() });

  console.log("who sees a panel");
  const anon = await panels(null);
  check("signed out: 200 and no panels (a visitor has none)", anon.status === 200 && J(anon.data) === J({ panels: [] }), J(anon));
  const r = await panels(ana);
  check("a signed-in player of a game whose rule 711 answers: the Day Info Card (and rule 713's Inventory Bar beside it), with the feature's name, the rule's number, the emoji, the Era number from the open Era, the day, and the even-day moon rule 712 (day 6 is even)",
    r.status === 200 && J(r.data.panels.map((p) => p.panel)) === J(["day-info-card", "inventory-bar"]) && J(r.data.panels[0]) === J({ panel: "day-info-card", entry: { id: "F1", name: "Day Info Card", art: null }, emoji: "🌓", era: 2, day: 6, rules: [712], rule: 711 }), J(r.data));
  d1(state, `UPDATE games SET day = 7 WHERE id = '${gid}'`);
  const card = async () => (await panels(ana)).data.panels.find((p) => p.panel === "day-info-card");
  const odd = await card();
  check("the next day, an odd one: the same card with the new day number and no moon rule (the panel is asked fresh, nothing is stored)", odd.day === 7 && J(odd.rules) === J([]) && odd.era === 2, J(odd));
  const noEra = (d1(state, `DELETE FROM eras WHERE game_id = '${gid}'`), await card());
  check("before any Era row: era is null, the card still shows", noEra.era === null && noEra.day === 7, J(noEra));
  const hr = await panels(hAna, "hunted");
  check("a game whose rules have no sitePanels hook: no panels", hr.status === 200 && J(hr.data) === J({ panels: [] }), J(hr));
  check("the page's other reads are unchanged: /api/day still answers and says nothing of panels", (await ana.get("/striking/api/day")).status === 200 && !("panels" in (await ana.get("/striking/api/day")).data.you));
  console.log("the page's side");
  const mk = async (r) => { const P = createPanels({ api: async () => r, rpill: (n) => `<b>${n}</b>` }); await P.load(); return P; };
  check("a failed read (a 500) leaves no card and nothing thrown; so does a read with no list", (await mk({ ok: false, status: 500, data: null })).cardHTML() === "" && (await mk({ ok: true, data: {} })).cardHTML() === "" && (await mk({ ok: true, data: { panels: [] } })).cardHTML() === "");
  const evil = (await mk({ ok: true, data: { panels: [{ panel: "day-info-card", entry: { id: "F1", name: '"><img src=x onerror=alert(1)>' }, emoji: "<script>1</script>", era: "<i>2</i>", day: 6, rules: ["<b>"] }] } })).cardHTML();
  check("everything on the card is escaped: a rule's emoji, an Era, the feature's name and a rule number cannot put markup on the page (the rule pill is the page's own)", !/<script|<img|<i>/.test(evil) && evil.includes("&lt;script&gt;") && evil.includes("&lt;i&gt;2&lt;/i&gt;") && evil.includes("&quot;&gt;&lt;img"), evil);
} finally {
  await srv?.stop();
  await stub?.stop();
}
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
