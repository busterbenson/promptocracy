// A night rule that fails HOLDS the board for a fix before it is skipped (rule 107.6; Buster, 2026-12-02: "Crashes should be caught and fixed on the spot and re-run
// until successful"). With NIGHT_HOLD_MINUTES set, a failing rule keeps the board waiting: nothing is written, the day keeps its error where the supervisor
// (moderator/supervisor.mjs) reads it, and every 5-minute tick runs the whole board again. When fixed rules are deployed the next tick's board runs clean, once.
// Past the hold the rule is skipped with its History line, as it is at once when the variable is not set (tests/night-isolation.mjs).
// A real `wrangler dev` on a throwaway LOCAL D1 with the fixture game `skipping` (the `mover` rules plus 507, whose night code always throws, and 508). "The fix is
// deployed" is the game row pointed at the `mover` bundle: the same rules without the failing one. Run: node tests/night-hold.mjs. Nothing here touches Cloudflare.
import { createHash } from "node:crypto";
import { rmSync } from "node:fs";
import { createGame, d1, freePort, join, migrate, newState, startRulesStub, startServer, client } from "./lib.mjs";

let pass = 0, fail = 0;
const check = (name, ok, detail = "") => { if (ok) { pass++; console.log(`  ok    ${name}`); } else { fail++; console.log(`  FAIL  ${name}${detail ? "  -> " + detail : ""}`); } };
const J = JSON.stringify;
const TOKEN = "mod-token-night-hold-0123456789abcdef";
const state = newState();
let srv, stub;
try {
  migrate(state);
  stub = await startRulesStub(await freePort(), { "/busterbenson/skipping/main/RULES.md": "# Rules\n" });
  const g = await createGame(state, { slug: "skipping", name: "Skipping", max: 4, rulesBase: stub.base, repo: "busterbenson/skipping" });
  d1(state, "CREATE TABLE IF NOT EXISTS dev_controls (key TEXT PRIMARY KEY, value TEXT)");
  const setClock = (iso) => d1(state, `INSERT INTO dev_controls (key, value) VALUES ('clock', '${iso}') ON CONFLICT (key) DO UPDATE SET value = excluded.value`);
  setClock("2026-03-08T19:00:00.000Z");
  srv = await startServer(state, await freePort(), ["DEV_MODE=1", "SITE_URL=http://skipping.test", `RULES_BASE_URL=${stub.base}`, "RNG_SEED=night-hold-test", "NIGHT_HOLD_MINUTES=120"]);
  const A = srv.base;
  await join(A, "skipping", g.code, { email: "ana@example.com", name: "Ana", color: "teal" });
  await join(A, "skipping", g.code, { email: "bo@example.com", name: "Bo", color: "cobalt" });
  const gid = d1(state, "SELECT id FROM games WHERE slug = 'skipping'")[0].id;
  d1(state, `UPDATE games SET status = 'playing', moderator_token_hash = '${createHash("sha256").update(TOKEN).digest("hex")}' WHERE id = '${gid}'`);
  const events = (kind) => d1(state, `SELECT text, day FROM events WHERE game_id = '${gid}' AND kind = '${kind}' ORDER BY id`);
  const day = (n) => d1(state, `SELECT status, board_at, last_error FROM days WHERE game_id = '${gid}' AND n = ${n}`)[0];
  const cron = async () => { const r = await fetch(`${A}/__scheduled?cron=*/5+*+*+*+*`, { signal: AbortSignal.timeout(30000) }); await r.text(); };
  const pending = async (slug) => (await fetch(`${A}/${slug}/api/moderator/pending`, { headers: { authorization: `Bearer ${TOKEN}` }, signal: AbortSignal.timeout(20000) })).json();
  await client(A).get("/skipping/api/day");
  const ids = d1(state, `SELECT id FROM players WHERE game_id = '${gid}' ORDER BY rowid`).map((r) => r.id);
  d1(state, `UPDATE players SET x = -3, y = -3, z = 0 WHERE id = '${ids[0]}'`);
  d1(state, `UPDATE players SET x = 3, y = 3, z = 0 WHERE id = '${ids[1]}'`);
  const written = () => events("rule_skipped").length + events("appeared").length + events("rule_log").length + events("points").length;

  console.log("night 1: rule 507 throws; the board is held, then the fixed rules are deployed");
  setClock("2026-03-09T07:00:05.000Z");
  await cron();
  check("inside the hold the board waits: the day is not done, board_at is not set, and the day's error names the rule", day(1)?.status !== "done" && day(1)?.board_at === null && /rule 507 \(night\) failed: its code failed \(the tripwire snapped\)/.test(day(1)?.last_error ?? ""), J(day(1)));
  check("a held board writes nothing: no skip line, no creature, no log line, no points", written() === 0, J([events("rule_skipped"), events("appeared")]));
  const p = await pending("skipping");
  check("the pending route shows the night and its error on a night with no job (the supervisor reads it)", p.job === null && p.night?.day === 1 && /rule 507 \(night\) failed/.test(p.night?.last_error ?? "") && p.night.board_at === null, J(p.night));
  setClock("2026-03-09T07:05:05.000Z");
  await cron();
  check("the next tick tries again and still writes nothing; History says once that the night is not finished", written() === 0 && day(1)?.status !== "done" && events("night_failed").length === 1, J(events("night_failed")));
  // The fix is live: the game now runs the bundle without the failing rule.
  d1(state, `UPDATE games SET slug = 'mover' WHERE id = '${gid}'`);
  setClock("2026-03-09T07:10:05.000Z");
  await cron();
  check("with the fixed rules live, the next tick's board runs: day 1 is done, board_at set, the error cleared", day(1)?.status === "done" && day(1)?.board_at !== null && !day(1)?.last_error, J(day(1)));
  check("the whole board ran once, on the fixed rules: one creature appeared, and no rule was skipped", events("appeared").length === 1 && events("rule_skipped").length === 0, J([events("appeared"), events("rule_skipped")]));
  await cron();
  check("a later tick writes nothing twice", events("appeared").length === 1);
  check("the pending route shows no night once the day is closed", (await pending("mover")).night === null);

  console.log("night 2: nobody fixes it; past the hold the rule is skipped and the night ends");
  d1(state, `UPDATE games SET slug = 'skipping' WHERE id = '${gid}'`);
  setClock("2026-03-10T07:00:05.000Z");
  await cron();
  check("night 2 is held too", day(2)?.status !== "done" && day(2)?.board_at === null && events("rule_skipped").length === 0, J(day(2)));
  setClock("2026-03-10T09:00:10.000Z");
  await cron();
  const sk = events("rule_skipped");
  check("past the hold (120 minutes) the rule is skipped with its History line and the rest of the night runs", day(2)?.status === "done" && day(2)?.board_at !== null && sk.length === 1 && sk[0].day === 2 && /^Rule 507 didn't act tonight/.test(sk[0].text) && events("appeared").length === 2, J([day(2), sk]));
} catch (e) {
  fail++;
  console.log("  FAIL  harness error:", e?.stack || e);
  if (srv) console.log(srv.log().slice(-2500));
} finally {
  if (srv) await srv.stop();
  if (stub) await stub.stop();
  rmSync(state, { recursive: true, force: true });
}
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
