// A night rule that fails HOLDS the board for a fix before it is skipped (rule 107.6; Buster, 2026-12-02: "Crashes should be caught and fixed on the spot and re-run
// until successful"). With NIGHT_HOLD_MINUTES set, a failing rule keeps the board waiting: nothing is written, the day keeps its error where the supervisor
// (moderator/supervisor.mjs) reads it, and every 5-minute tick runs the whole board again. When fixed rules are deployed the next tick's board runs clean, once.
// Past the hold the rule is skipped with its History line, as it is at once when the variable is not set (tests/night-isolation.mjs).
// A real `wrangler dev` on a throwaway LOCAL D1 with the fixture game `skipping` (the `mover` rules plus 507, whose night code always throws, and 508). "The fix is
// deployed" is the game row pointed at the `mover` bundle: the same rules without the failing one. Run: node tests/night-hold.mjs. Nothing here touches Cloudflare.
import { createHash } from "node:crypto";
import { cpSync, existsSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { scratchDir } from "./scratch.mjs";
import { tmpdir } from "node:os";
import { join as pathJoin } from "node:path";
import { RESULT_FILE, ROOT, git } from "../moderator/process-day.mjs";
import { readState, tick } from "../moderator/supervisor.mjs";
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

  // The two halves together: the Worker holds the board, and the supervisor's REAL tick (moderator/supervisor.mjs) reads the error from the real pending route, reads
  // the board from the real public pages, reproduces the failure in its simulation, fixes the rule behind its guards, publishes (push, tag, deploy trigger, the History
  // line through the real notice route), and the Worker's next tick runs the whole board once. Stand-ins: the fixer is scripted (no model), the game's repo is a local
  // bare repo of the fixture, and "the deploy finished" is the game row pointed at the `mover` bundle, as above. No Cloudflare, no GitHub, no model.
  console.log("night 3: the supervisor's own tick fixes the held board");
  const T = scratchDir("night-hold-");
  try {
    const seed = pathJoin(T, "seed"), bare = pathJoin(T, "origin.git"), stateDir = pathJoin(T, "state"), notifyDir = pathJoin(T, "notify");
    cpSync(pathJoin(ROOT, "tests", "fixtures", "games", "skipping"), seed, { recursive: true });
    git(["init", "-q", "-b", "main"], seed); git(["add", "-A"], seed); git(["commit", "-q", "-m", "the game"], seed); git(["tag", "day-2"], seed);
    git(["clone", "-q", "--bare", seed, bare], T);
    setClock("2026-03-11T07:00:05.000Z");
    await cron();
    check("night 3 is held on rule 507", day(3)?.status !== "done" && day(3)?.board_at === null && /rule 507 \(night\) failed/.test(day(3)?.last_error ?? ""), J(day(3)));
    const before = written();
    const FIXED = 'import { defineRule, effects } from "promptocracy/engine";\n\nexport default defineRule({\n  rule: 507,\n  /** @rule 507.1 */\n  night() {\n    return [effects.log("The tripwire snapped (507.1).")];\n  },\n});\n';
    const FIXED_TEST = 'import { test } from "node:test";\nimport assert from "node:assert/strict";\nimport { makeCtx } from "promptocracy/engine/testing";\nimport rule from "./507.ts";\n\ntest("507.1: the tripwire snaps each night, told in the night\'s log", () => {\n  assert.deepEqual(rule.night!(makeCtx({ day: 2 }), { applied: [] }), [{ type: "log", template: "The tripwire snapped (507.1).", args: {} }]);\n});\n';
    const prompts = [], deploys = [];
    const model = async ({ prompt, cwd }) => { prompts.push(prompt); writeFileSync(pathJoin(cwd, "rules", "507.ts"), FIXED); writeFileSync(pathJoin(cwd, "rules", "507.test.ts"), FIXED_TEST); writeFileSync(pathJoin(cwd, RESULT_FILE), J({ fixed: true, what: "Rule 507's night code threw every night; it now says the tripwire snapped, as 507.1 does." })); return { ok: true, timedOut: false, out: "" }; };
    const o = { slug: "skipping", api: A, token: TOKEN, repoUrl: bare, stateDir, notifyDir, publish: true, restart: false, carry: false, model, seeds: 20, deploy: async (d) => { deploys.push(d); }, now: () => Date.parse("2026-03-11T07:01:00.000Z") };
    const r1 = await tick(o);
    const st = readState(o), b = st.nights?.[3]?.board?.[0];
    check("the supervisor's tick reads the held night from the real pending route and fixes rule 507", r1.status === "ok" && r1.did.some((x) => /fixed rule 507 for the board/.test(x)) && b?.rule === 507 && b.fixed === true && b.reproduced === true, J([r1, b]));
    check("the fixer was given the Worker's own error and the rule's voted words", prompts.length === 1 && /the tripwire snapped/.test(prompts[0]) && /507\.1/.test(prompts[0]), String(prompts[0]).slice(0, 300));
    const tags = git(["tag", "-l"], bare).trim().split("\n");
    check("the fix is published: pushed to the game's main, tagged day-2.1, the deploy asked for once", b?.publish?.published === true && b.publish.deployed === true && tags.includes("day-2.1") && /effects\.log/.test(git(["show", "day-2.1:rules/507.ts"], bare)) && git(["rev-parse", "main"], bare).trim() === git(["rev-parse", "day-2.1^{commit}"], bare).trim() && deploys.length === 1, J([b?.publish, tags, deploys]));
    check("the rulebook's words are untouched by the fix", git(["show", "day-2.1:RULES.md"], bare) === readFileSync(pathJoin(seed, "RULES.md"), "utf8"));
    check("History says the moderator fixed the rule (the real notice route, on a locked night)", events("moderator_notice").some((e) => /^Chalant fixed rule 507's code at night: /.test(e.text)), J(events("moderator_notice")));
    check("the board is still held and unwritten until the fixed rules are live", written() === before && day(3)?.board_at === null, J(day(3)));
    const r2 = await tick(o);
    check("a second tick on the same error does not fix or publish again", r2.status === "ok" && readState(o).nights[3].board.length === 1 && deploys.length === 1 && !git(["tag", "-l"], bare).includes("day-2.2"), J(r2));
    d1(state, `UPDATE games SET slug = 'mover' WHERE id = '${gid}'`);   // the deploy finished: the game runs the rules without the failure
    setClock("2026-03-11T07:10:05.000Z");
    await cron();
    check("the Worker's next tick runs the whole board once: day 3 done, the error cleared, no rule skipped that night", day(3)?.status === "done" && day(3)?.board_at !== null && !day(3)?.last_error && !events("rule_skipped").some((e) => e.day === 3) && events("appeared").length === 3, J([day(3), events("rule_skipped"), events("appeared").length]));
    check("no notification file is written at night", !existsSync(notifyDir) || readdirSync(notifyDir).length === 0);
  } finally { if (T.startsWith(tmpdir())) rmSync(T, { recursive: true, force: true }); }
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
