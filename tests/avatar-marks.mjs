// A rule has the board draw an item on a player's avatar (rule 701.1; capability `avatar-marks`; Rickshaw's P76, 525.1): a real `wrangler dev` on a throwaway LOCAL D1 with the fixture game `visited`. Its rule 711
// (a TEST FIXTURE, not a rule of any real game) marks a living player who gave a Flower (I1) to a creature today with that Flower; the platform stores nothing, so the mark is gone when the next day begins.
// Nothing touches Cloudflare. Run: node tests/avatar-marks.mjs
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { ROOT, createGame, d1, freePort, join, migrate, newState, r2Put, startRulesStub, startServer } from "./lib.mjs";
import { stubPng } from "../src/lib/art.js";

let pass = 0, fail = 0;
const check = (name, ok, detail = "") => { if (ok) { pass++; console.log(`  ok    ${name}`); } else { fail++; console.log(`  FAIL  ${name}${detail ? "  -> " + detail : ""}`); } };
const J = JSON.stringify;
const state = newState();
const FLOWER_ART = "e02578618ba92f4d8df0abdaf43bee952088a4dd0ebe59a453fafcaa0544f565";
let srv, stub;
try {
  migrate(state);
  r2Put(state, `art/${FLOWER_ART}`, stubPng(3));
  stub = await startRulesStub(await freePort(), { "/busterbenson/visited/main/RULES.md": readFileSync(ROOT + "/tests/fixtures/games/visited/RULES.md", "utf8"), "/busterbenson/hunted/main/RULES.md": readFileSync(ROOT + "/tests/fixtures/games/hunted/RULES.md", "utf8") });
  const g = await createGame(state, { slug: "visited", name: "Visited", max: 6, rulesBase: stub.base, repo: "busterbenson/visited" });
  d1(state, "CREATE TABLE IF NOT EXISTS dev_controls (key TEXT PRIMARY KEY, value TEXT)");
  d1(state, `INSERT INTO dev_controls (key, value) VALUES ('clock', '2026-03-08T19:00:00.000Z') ON CONFLICT (key) DO UPDATE SET value = excluded.value`);
  const port = await freePort();
  srv = await startServer(state, port, ["DEV_MODE=1", `SITE_URL=http://127.0.0.1:${port}`, `RULES_BASE_URL=${stub.base}`]);
  const gid = d1(state, "SELECT id FROM games WHERE slug = 'visited'")[0].id;
  const ana = await join(srv.base, "visited", g.code, { email: "ana@example.com", name: "Ana", color: "teal" });
  const bo = await join(srv.base, "visited", g.code, { email: "bo@example.com", name: "Bo", color: "cobalt" });
  await join(srv.base, "visited", g.code, { email: "cy@example.com", name: "Cy", color: "jade" });
  const day0 = (await ana.get("/visited/api/board")).data.pieces;
  check("before the game starts (no day yet): the board answers, every piece's marks is []", day0.length === 3 && day0.every((p) => Array.isArray(p.marks) && p.marks.length === 0), J(day0.map((p) => p.marks)));
  const TOKEN = "mod-token-0123456789abcdefghij";
  d1(state, [
    `UPDATE games SET status = 'playing', day = 3, phase = 'open', moderator_token_hash = '${createHash("sha256").update(TOKEN).digest("hex")}' WHERE id = '${gid}'`,
    `INSERT INTO days (game_id, n, starts_at, ends_at, status, electorate) VALUES ('${gid}', 3, '2026-03-08T08:00:00.000Z', '2026-03-09T08:00:00.000Z', 'open', 3)`,
  ].join("; "));
  const pid = (n) => d1(state, `SELECT id FROM players WHERE game_id = '${gid}' AND display_name = '${n}'`)[0].id;
  const put = (n, x, y) => d1(state, `UPDATE players SET x = ${x}, y = ${y}, z = 0 WHERE game_id = '${gid}' AND display_name = '${n}'`);
  const setFlowers = (n, count) => d1(state, `DELETE FROM player_items WHERE game_id = '${gid}' AND player_id = '${pid(n)}'; INSERT INTO player_items (game_id, player_id, entry_id, count) VALUES ('${gid}', '${pid(n)}', 'I1', ${count})`);
  put("Ana", 0, 0); put("Bo", 1, 1); put("Cy", 8, 8); setFlowers("Ana", 2); setFlowers("Bo", 1);
  d1(state, `INSERT INTO creatures (game_id, entry_id, x, y, z, hearts, appeared_day) VALUES ('${gid}', 'C2', 1, 0, 0, 2, 1)`);
  const moth = d1(state, "SELECT MAX(id) AS id FROM creatures")[0].id;
  const pieces = async () => (await ana.get("/visited/api/board")).data.pieces;
  const markOf = (ps, name) => ps.find((p) => p.name === name)?.marks;

  console.log("before any give");
  const p0 = await pieces();
  check("api/board: every piece carries marks, and it is [] for all of them", p0.length === 3 && p0.every((p) => Array.isArray(p.marks) && p0.every(() => p.marks.length === 0)), J(p0.map((p) => p.marks)));

  console.log("a Flower given to a creature");
  const gave = await ana.post("/visited/api/give-creature", { creature: moth, entry: "I1" });
  check("Ana gives the Moth a Flower: 200", gave.status === 200 && gave.data.ok, gave.text);
  const p1 = await pieces();
  const ma = markOf(p1, "Ana");
  check("api/board: Ana's piece carries one mark, the Flower, with its name and the address of its drawing", ma?.length === 1 && ma[0].entry === "I1" && ma[0].name === "Flower" && ma[0].art === `/visited/art/${FLOWER_ART}`, J(ma));
  check("api/board: nobody else's piece carries a mark (Bo, next to Ana and holding a Flower, gave nothing)", J(markOf(p1, "Bo")) === "[]" && J(markOf(p1, "Cy")) === "[]", J(p1.map((p) => p.marks)));
  check("api/board stays public: a signed-out visitor sees the same mark", ma?.length === 1 && J(markOf((await (await fetch(srv.base + "/visited/api/board")).json()).pieces, "Ana")) === J(ma));

  console.log("the next day");
  const again = await bo.post("/visited/api/give-creature", { creature: moth, entry: "I1" });
  const p3 = await pieces();
  check("Bo gives the Moth a Flower: 200; now Bo is marked too and Ana still is (both gave today)", again.status === 200 && p3.find((p) => p.name === "Bo").marks.length === 1 && p3.find((p) => p.name === "Ana").marks.length === 1 && p3.find((p) => p.name === "Cy").marks.length === 0, again.text + J(p3.map((p) => p.marks)));
  d1(state, [
    `UPDATE games SET day = 4 WHERE id = '${gid}'`,
    `UPDATE days SET status = 'done' WHERE game_id = '${gid}' AND n = 3`,
    `INSERT INTO days (game_id, n, starts_at, ends_at, status, electorate) VALUES ('${gid}', 4, '2026-03-09T08:00:00.000Z', '2026-03-10T08:00:00.000Z', 'open', 3)`,
  ].join("; "));
  d1(state, `INSERT INTO dev_controls (key, value) VALUES ('clock', '2026-03-09T19:00:00.000Z') ON CONFLICT (key) DO UPDATE SET value = excluded.value`);
  const p4 = await pieces();
  check("api/board on day 4: no piece is marked (the give was day 3; nothing was stored to clear)", p4.every((p) => p.marks.length === 0), J(p4.map((p) => p.marks)));
  check("no table or column was added for it: the platform stores nothing", d1(state, "SELECT COUNT(*) AS n FROM sqlite_master WHERE name LIKE '%mark%' OR sql LIKE '%avatar%'")[0].n === 0);
  console.log("a game whose rules have no avatarMarks rule");
  const h = await createGame(state, { slug: "hunted", name: "Hunted", max: 6, rulesBase: stub.base, repo: "busterbenson/hunted" });
  const hana = await join(srv.base, "hunted", h.code, { email: "hana@example.com", name: "Hana", color: "teal" });
  const hb = (await hana.get("/hunted/api/board")).data;
  check("api/board: its pieces carry marks: [] (the hook is never asked)", hb.pieces.length === 1 && hb.pieces.every((p) => Array.isArray(p.marks) && p.marks.length === 0), J(hb.pieces.map((p) => p.marks)));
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
