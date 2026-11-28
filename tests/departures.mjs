// The tiles pieces left today (rule 504.2; capability `departures`; migration 0029): a real `wrangler dev` on a throwaway LOCAL D1 with the fixture game `tiled`,
// whose test-only rule 510 refuses a move onto a Bog tile (T2) that a piece moved off today (ctx.leftToday). A move writes one tile_departures row (the tile the
// piece left); a refused move writes none; the day's list is empty again on the next day (the midnight run); the platform blocks nothing by itself.
// Run: node tests/departures.mjs. Nothing here touches Cloudflare.
import { readFileSync } from "node:fs";
import { join as pjoin } from "node:path";
import { ROOT, client, createGame, d1, freePort, join, migrate, newState, startRulesStub, startServer } from "./lib.mjs";

let pass = 0, fail = 0;
const check = (name, ok, detail = "") => { if (ok) { pass++; console.log(`  ok    ${name}`); } else { fail++; console.log(`  FAIL  ${name}${detail ? "  -> " + detail : ""}`); } };
const J = JSON.stringify;
const state = newState();
let srv, stub;
try {
  migrate(state);
  const cols = d1(state, "SELECT name FROM pragma_table_info('tile_departures')").map((r) => r.name);
  check("migration 0029 makes tile_departures (game, day, player, the tile's x/y/z, when)", ["id", "game_id", "day", "player_id", "x", "y", "z", "created_at"].every((c) => cols.includes(c)), J(cols));
  stub = await startRulesStub(await freePort(), { "/busterbenson/tiled/main/RULES.md": readFileSync(pjoin(ROOT, "tests/fixtures/games/tiled/RULES.md"), "utf8") });
  const g = await createGame(state, { slug: "tiled", name: "Tiled", max: 4, rulesBase: stub.base, repo: "busterbenson/tiled" });
  d1(state, "CREATE TABLE IF NOT EXISTS dev_controls (key TEXT PRIMARY KEY, value TEXT)");
  const setClock = (iso) => d1(state, `INSERT INTO dev_controls (key, value) VALUES ('clock', '${iso}') ON CONFLICT (key) DO UPDATE SET value = excluded.value`);
  setClock("2026-03-08T19:00:00.000Z");
  const port = await freePort();
  srv = await startServer(state, port, ["DEV_MODE=1", `SITE_URL=http://127.0.0.1:${port}`, `RULES_BASE_URL=${stub.base}`]);
  const A = srv.base;
  const ana = await join(A, "tiled", g.code, { email: "ana@example.com", name: "Ana", color: "teal" });
  const bo = await join(A, "tiled", g.code, { email: "bo@example.com", name: "Bo", color: "cobalt" });
  const cy = await join(A, "tiled", g.code, { email: "cy@example.com", name: "Cy", color: "jade" });
  const gid = d1(state, "SELECT id FROM games WHERE slug = 'tiled'")[0].id;
  d1(state, `UPDATE games SET status = 'playing' WHERE id = '${gid}'`);
  await client(A).get("/tiled/api/day");   // opens day 1
  const pid = (n) => d1(state, `SELECT id FROM players WHERE game_id = '${gid}' AND display_name = '${n}'`)[0].id;
  const place = (n, x, y) => d1(state, `UPDATE players SET x = ${x}, y = ${y}, z = 0 WHERE game_id = '${gid}' AND display_name = '${n}'`);
  const at = (n) => d1(state, `SELECT x, y, z FROM players WHERE game_id = '${gid}' AND display_name = '${n}'`)[0];
  const entry = (x, y, e) => d1(state, `UPDATE tiles SET entry_id = '${e}' WHERE game_id = '${gid}' AND x = ${x} AND y = ${y} AND z = 0`);
  const rows = (day) => d1(state, `SELECT d.day, p.display_name AS who, d.x, d.y, d.z FROM tile_departures d JOIN players p ON p.id = d.player_id AND p.game_id = d.game_id WHERE d.game_id = '${gid}'${day ? ` AND d.day = ${day}` : ""} ORDER BY d.id`);
  const mv = (c, x, y) => c.post("/tiled/api/action", { kind: "move", x, y, z: 0 });
  const cron = async () => { const r = await fetch(`${A}/__scheduled?cron=*/5+*+*+*+*`, { signal: AbortSignal.timeout(30000) }); await r.text(); };

  console.log("day 1: a move records the tile the piece left");
  // Ana stands on a Bog (T2) tile A=(0,0); Bo on a Grass (T1) tile B=(1,0); Cy beside B.
  place("Ana", 0, 0); place("Bo", 1, 0); place("Cy", 1, 1);
  entry(0, 0, "T2"); entry(1, 0, "T1");
  check("before any move there are no rows", rows().length === 0);
  const m1 = await mv(ana, 0, 1);
  check("Ana moves off A: 200, and there is one row (day 1, Ana, A's x/y/z)", m1.status === 200 && J(rows()) === J([{ day: 1, who: "Ana", x: 0, y: 0, z: 0 }]), m1.text + J(rows()));
  const m2 = await mv(bo, 0, 0);
  check("Bo moves onto A the same day: refused with rule 510's reason (409), Bo stays, and Bo has no row", m2.status === 409 && /stinks until tomorrow \(510\.1\)/.test(m2.data.error) && at("Bo").x === 1 && rows().length === 1, m2.text + J(rows()));
  const m3 = await mv(bo, 50, 50);
  check("a move the rules refuse for another reason (uncharted tile) writes no row", m3.status >= 400 && rows().length === 1, m3.text);
  const m4 = await mv(bo, 2, 0);
  check("negative control: Bo moves off B (Grass) to a free tile: lands, and B is recorded for Bo", m4.status === 200 && J(rows().map((r) => [r.who, r.x, r.y])) === J([["Ana", 0, 0], ["Bo", 1, 0]]), m4.text + J(rows()));
  const m5 = await mv(cy, 1, 0);
  check("negative control: Cy moves onto B, a tile that was left today but is not a Bog: it lands (the platform blocks nothing by itself)", m5.status === 200 && at("Cy").x === 1 && at("Cy").y === 0, m5.text);
  check("the row of the move that landed carries the piece's tile from before it moved, not where it went (Cy left (1,1))", J(rows().filter((r) => r.who === "Cy").map((r) => [r.x, r.y])) === J([[1, 1]]), J(rows()));

  console.log("the day boundary: the next day starts with nothing left");
  setClock("2026-03-09T07:00:01.000Z");   // 1 s after midnight, the cron not yet run: the lock refuses, and nothing is written
  const late = await mv(ana, 0, 2);
  check("a move after midnight, before the night has run, is refused by the lock and writes no row", late.status === 423 && rows().length === 3, late.text + J(rows()));
  setClock("2026-03-09T07:00:05.000Z");
  await cron();
  const day = d1(state, `SELECT day, status, phase FROM games WHERE id = '${gid}'`)[0];
  check("the midnight run opens day 2; the day-1 rows are kept", day.day === 2 && rows(1).length === 3 && rows(2).length === 0, J([day, rows().length]));
  place("Bo", 1, 0);
  const n1 = await mv(bo, 0, 0);
  check("on day 2 Bo moves onto A (a Bog Ana left on day 1) and it lands: yesterday's departure is not in today's ctx.leftToday", n1.status === 200 && at("Bo").x === 0 && at("Bo").y === 0, n1.text);
  check("the day-2 row is Bo's departure from (1,0); the day-1 rows are unchanged", J(rows(2).map((r) => [r.who, r.x, r.y])) === J([["Bo", 1, 0]]) && rows(1).length === 3, J(rows()));

  console.log("a race: one piece leaves a Bog while another moves onto it");
  d1(state, `INSERT OR IGNORE INTO tiles (game_id, x, y, z, charted_at) VALUES ('${gid}', -2, 0, 0, 'x'), ('${gid}', -3, 0, 0, 'x'), ('${gid}', -2, -1, 0, 'x')`);
  entry(-2, 0, "T2");
  place("Ana", -2, 0); place("Cy", -3, 0);
  const [ra, rc] = await Promise.all([mv(ana, -2, -1), mv(cy, -2, 0)]);
  const bogRows = rows(2).filter((r) => r.x === -2 && r.y === 0);
  check("Ana leaves the Bog and Cy moves onto it in the same instant: Ana lands, Cy is refused (the tile is occupied, or already left today), and Cy never stands on a Bog that has a departure row today",
    !(at("Cy").x === -2 && at("Cy").y === 0 && bogRows.length > 0) && ra.status === 200 && rc.status >= 400, J([ra.text, rc.text, at("Cy"), bogRows]));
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
