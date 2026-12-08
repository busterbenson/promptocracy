// The operator's replay of ONE logged player action under the CURRENT rules (route `replay-action`, scripts/replay-action.mjs), over the real Worker: a real `wrangler dev` on a throwaway LOCAL D1 with the fixture
// game `slaying` (its rule 708, a TEST FIXTURE: a strike takes the last heart too, and each living player next to a creature that dies gets 3 points). The scene is the one this was built for: under the
// rules of the day a strike could not take a Blob's last heart, so Ana's logged strike changed nothing and spent her punch; the rules are now different. The logged strike is put in History by a direct INSERT
// (what the old rules left behind: the strike line, the Blob still at 1 heart). The route then applies it once: the Blob dies, the neighbours get points, History's first line says so, and the punch count
// (the day's strike lines) is untouched. Also: a second POST is 409, a creature already gone and an actor who is not living are refused, no token is 401, and the script. Run: node tests/replay-action.mjs
// LOCAL D1 only; the clock is a dev_controls row; nothing here reaches production or any file store under ~/chalantbot.
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { homedir } from "node:os";
import { readFileSync } from "node:fs";
import { ROOT, createGame, d1, freePort, join, migrate, newState, startRulesStub, startServer } from "./lib.mjs";
import { tileLabel } from "../src/lib/geometry.js";
import { describe as describePlan, run as runScript } from "../scripts/replay-action.mjs";

let pass = 0, fail = 0;
const check = (name, ok, detail = "") => { if (ok) { pass++; console.log(`  ok    ${name}`); } else { fail++; console.log(`  FAIL  ${name}${detail ? "  -> " + detail : ""}`); } };
const J = JSON.stringify;
const TOKEN = "replay-action-token-0123456789abcd";
const state = newState();
let srv, stub;
try {
  check("guard: the test's state dir is a temp dir, never under ~/chalantbot", !state.startsWith(`${homedir()}/chalantbot`) && /promptocracy-test-/.test(state), state);
  migrate(state);
  stub = await startRulesStub(await freePort(), { "/busterbenson/slaying/main/RULES.md": readFileSync(ROOT + "/tests/fixtures/games/slaying/RULES.md", "utf8") });
  const g = await createGame(state, { slug: "slaying", name: "Slaying", max: 6, rulesBase: stub.base, repo: "busterbenson/slaying" });
  d1(state, "CREATE TABLE IF NOT EXISTS dev_controls (key TEXT PRIMARY KEY, value TEXT)");
  const setClock = (iso) => d1(state, `INSERT INTO dev_controls (key, value) VALUES ('clock', '${iso}') ON CONFLICT (key) DO UPDATE SET value = excluded.value`);
  setClock("2026-03-08T19:00:00.000Z");
  const port = await freePort();
  srv = await startServer(state, port, ["DEV_MODE=1", `SITE_URL=http://127.0.0.1:${port}`, `RULES_BASE_URL=${stub.base}`]);
  const A = srv.base;
  const gid = d1(state, "SELECT id FROM games WHERE slug = 'slaying'")[0].id;
  for (const [n, c] of [["Ana", "teal"], ["Bo", "cobalt"], ["Cy", "jade"], ["Dee", "vermilion"]]) await join(A, "slaying", g.code, { email: `${n.toLowerCase()}@example.com`, name: n, color: c });
  d1(state, [
    `UPDATE games SET status = 'playing', day = 3, phase = 'open', moderator_token_hash = '${createHash("sha256").update(TOKEN).digest("hex")}' WHERE id = '${gid}'`,
    `INSERT INTO days (game_id, n, starts_at, ends_at, status, electorate) VALUES ('${gid}', 3, '2026-03-08T08:00:00.000Z', '2026-03-09T08:00:00.000Z', 'open', 4)`,
  ].join("; "));
  const pid = (n) => d1(state, `SELECT id FROM players WHERE game_id = '${gid}' AND display_name = '${n}'`)[0].id;
  const put = (n, x, y) => d1(state, `UPDATE players SET x = ${x}, y = ${y}, z = 0 WHERE game_id = '${gid}' AND display_name = '${n}'`);
  const score = (n) => d1(state, `SELECT score FROM players WHERE game_id = '${gid}' AND display_name = '${n}'`)[0].score;
  const creature = (x, y, hearts, gone = "NULL") => { d1(state, `INSERT INTO creatures (game_id, entry_id, x, y, z, hearts, appeared_day, gone_day) VALUES ('${gid}', 'C1', ${x}, ${y}, 0, ${hearts}, 1, ${gone})`); return d1(state, "SELECT MAX(id) AS id FROM creatures")[0].id; };
  // History's own-move lines: the new kind carries the destination in its args (template 'walked'); an older line has only its sentence, read back by label
  const walked = (who, x, y) => d1(state, `INSERT INTO events (game_id, kind, text, created_at, day, phase, template, args, player_id) VALUES ('${gid}', 'piece_moved', '${who} (Teal) moved to ${tileLabel(x, y, 0)}.', '2026-03-08T17:00:00.000Z', 3, 'day', 'walked', json_object('to', json_object('x', ${x}, 'y', ${y}, 'z', 0)), '${pid(who)}')`);
  const walkedOld = (who, x, y) => d1(state, `INSERT INTO events (game_id, kind, text, created_at, day, phase, player_id) VALUES ('${gid}', 'piece_moved', '${who} (Teal) moved to ${tileLabel(x, y, 0)}.', '2026-03-08T17:00:00.000Z', 3, 'day', '${pid(who)}')`);
  const row = (id) => d1(state, `SELECT hearts, gone_day FROM creatures WHERE id = ${id}`)[0];
  // what the old rules left behind: the strike line a player's strike writes (src/routes/api-strike.ts), with the creature untouched
  const logStrike = (who, creatureId) => { d1(state, `INSERT INTO events (game_id, kind, text, created_at, day, phase, template, args, player_id) VALUES ('${gid}', 'creature_struck', '${who} struck Blob.', '2026-03-08T18:00:00.000Z', 3, 'day', 'creatureStruck', json_object('by', '${pid(who)}', 'creature', ${creatureId}), '${pid(who)}')`); return d1(state, "SELECT MAX(id) AS id FROM events")[0].id; };
  const punches = () => d1(state, `SELECT COUNT(*) AS n FROM events WHERE game_id = '${gid}' AND day = 3 AND kind IN ('creature_struck', 'player_struck') AND player_id IS NOT NULL`)[0].n;
  const nEvents = () => d1(state, `SELECT COUNT(*) AS n FROM events WHERE game_id = '${gid}'`)[0].n;
  const after = (id) => d1(state, `SELECT id, kind, text FROM events WHERE game_id = '${gid}' AND id > ${id} ORDER BY id`);
  const mod = async (method, path, body, token = TOKEN) => {
    const go = () => fetch(`${A}/slaying/api/moderator/${path}`, { method, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body ? { "content-type": "application/json" } : {}) }, body: body ? J(body) : undefined, signal: AbortSignal.timeout(60000) });
    const r = await go().catch(() => go()), text = await r.text();
    let data = null; try { data = JSON.parse(text); } catch { /* not json */ }
    return { status: r.status, data, text };
  };
  await (await fetch(`${A}/slaying/api/day`)).text();   // opens the day's rows

  // The scene: Ana (0,0) struck the 1-heart Blob at (1,0) while the old gate held, so it lived. Bo stands at (2,0), next to the Blob; Cy is far away.
  // Ana walked to (0,0) (an old sentence line), struck, then walked away to (5,5): she stands at (5,5) now, nowhere near the Blob. The replay must still treat her as next to it (602.2).
  walkedOld("Ana", 3, 3); walkedOld("Ana", 0, 0);
  put("Ana", 0, 0); put("Bo", 2, 0); put("Cy", 6, 6); put("Dee", 7, 0);
  const blob = creature(1, 0, 1), strikeId = logStrike("Ana", blob);
  walked("Ana", 5, 5); put("Ana", 5, 5);
  const base = nEvents(), punchBefore = punches();
  check("the scene: the Blob lives at 1 heart, one strike is logged, nobody has points", row(blob).hearts === 1 && row(blob).gone_day === null && punchBefore === 1 && ["Ana", "Bo", "Cy"].every((n) => score(n) === 0));

  console.log("the list finds the action id");
  const list = await mod("GET", "replay-action?list=Ana");
  check("GET ?list=Ana names her logged strike with its id, kind, target and day", list.status === 200 && list.data.actions?.length === 1 && list.data.actions[0].id === strikeId && list.data.actions[0].kind === "strike" && list.data.actions[0].target === "Blob" && list.data.actions[0].day === 3, list.text);
  const noOne = await mod("GET", "replay-action?list=Nobody");
  check("an unknown player is a 404, a missing name a 400", noOne.status === 404 && (await mod("GET", "replay-action")).status === 400, noOne.text);

  console.log("the dry run reads only");
  const plan = await mod("GET", `replay-action?action=${strikeId}`);
  check("the plan names who, what, whom and when, says Ana is placed where she stood when she struck (not where she is now), and has not been replayed",
    plan.status === 200 && plan.data.action.id === strikeId && plan.data.action.by === "Ana" && plan.data.action.kind === "strike" && plan.data.action.target === "Blob" && !!plan.data.action.at && plan.data.acting.includes(`Ana is placed where they stood when they struck (${tileLabel(0, 0, 0)})`) && /everyone else is where they are now/.test(plan.data.acting) && !plan.data.acting.includes(tileLabel(5, 5, 0)) && plan.data.already_replayed === false && plan.data.can_apply === true, plan.text);
  check("the plan lists the effects the current rules give: the Blob loses its last heart, Ana and Bo get 3 points, Cy none",
    J(plan.data.effects.map((e) => e.type)) === J(["hurt", "points", "points"]) && plan.data.effects.filter((e) => e.type === "points").map((e) => e.player).sort().join() === [pid("Ana"), pid("Bo")].sort().join() && plan.data.effects[1].delta === 3, J(plan.data.effects));
  check("the dry run wrote nothing: no line, the Blob alive, no points", nEvents() === base && row(blob).hearts === 1 && score("Ana") === 0);
  const none = await mod("GET", `replay-action?action=${strikeId}`, null, null), wrong = await mod("POST", "replay-action", { action: strikeId }, "wrong-token-0123456789abcdefgh");
  check("no token and a wrong token are 401", none.status === 401 && wrong.status === 401 && nEvents() === base);
  const bad = await Promise.all([{}, { action: "x" }, { action: 0 }].map((b) => mod("POST", "replay-action", b)));
  const notStrike = await mod("POST", "replay-action", { action: d1(state, `SELECT MIN(id) AS id FROM events WHERE game_id = '${gid}'`)[0].id });
  check("no id, a word and 0 are 400; a History line that is not a logged strike is 404; none writes", bad.every((r) => r.status === 400) && notStrike.status === 404 && nEvents() === base, J([bad.map((r) => r.status), notStrike.status]));

  console.log("the apply: once, History first, no new punch");
  const ok = await mod("POST", "replay-action", { action: strikeId });
  check("POST applies it: 200", ok.status === 200 && ok.data.applied === true && ok.data.action === strikeId, ok.text);
  check("the Blob died and left the board (603.2): 0 hearts, gone on day 3", row(blob).hearts === 0 && row(blob).gone_day === 3, J(row(blob)));
  check("605.2: Ana and Bo (next to it) have 3 points each, Cy and Dee none", score("Ana") === 3 && score("Bo") === 3 && score("Cy") === 0 && score("Dee") === 0, J(["Ana", "Bo", "Cy", "Dee"].map(score)));
  const lines = after(strikeId).filter((l) => l.kind !== "piece_moved");   // Ana's walk away is History's, not the replay's
  check("History's FIRST new line is the moderator's: \"The moderator applied Ana's strike at Blob again under today's rules (moderator ruling, 03-08).\" and then the rule's own lines (lost 1 heart, died, points)",
    lines[0].kind === "moderator_notice" && lines[0].text === "The moderator applied Ana's strike at Blob again under today's rules (moderator ruling, 03-08)." && lines.slice(1).some((l) => l.text === "Blob died.") && lines.filter((l) => l.kind === "points").length === 2, J(lines));
  check("the replay is not a new action: the day's strike lines (the punch count) are unchanged, and no creature_struck line was added", punches() === punchBefore && !lines.some((l) => l.kind === "creature_struck" || l.kind === "player_struck"), J([punches(), lines.map((l) => l.kind)]));
  const again = await mod("POST", "replay-action", { action: strikeId }), planAfter = await mod("GET", `replay-action?action=${strikeId}`);
  check("a second POST is 409, writes nothing, and the plan now says it was already replayed", again.status === 409 && /already/i.test(again.data.error) && planAfter.data.already_replayed === true && planAfter.data.can_apply === false && score("Ana") === 3 && after(strikeId).filter((l) => l.kind !== "piece_moved").length === lines.length, again.text);

  console.log("refusals write nothing");
  const goneStrike = logStrike("Cy", blob), eGone = nEvents();
  const gone = await mod("POST", "replay-action", { action: goneStrike }), goneDry = await mod("GET", `replay-action?action=${goneStrike}`);
  check("the creature is gone: 409 \"The creature is no longer on the board.\", the dry run says it cannot apply; nothing written", gone.status === 409 && gone.data.error === "The creature is no longer on the board." && goneDry.data.can_apply === false && goneDry.data.problem === gone.data.error && nEvents() === eGone && score("Cy") === 0, J([gone, goneDry.data]));
  // no move line before the strike (Bo never moved in History): the place cannot be reconstructed, so refuse; his CURRENT place (2,0) is next to this Blob and would have paid points, which must NOT happen
  const near = creature(3, 0, 1), noMove = logStrike("Bo", near), eNoMove = nEvents(), pointsBo = score("Bo");
  const noPos = await mod("POST", "replay-action", { action: noMove }), noPosDry = await mod("GET", `replay-action?action=${noMove}`);
  check("no move line before the strike: 409 with a clear problem (never the current position), the dry run says it cannot apply; nothing written, no points",
    noPos.status === 409 && /stood when they struck cannot be found in History/.test(noPos.data.error) && noPosDry.data.can_apply === false && /cannot be found in History/.test(noPosDry.data.problem) && nEvents() === eNoMove && row(near).hearts === 1 && score("Bo") === pointsBo, noPos.text);
  const live = creature(7, 1, 1), deadStrike = logStrike("Dee", live);
  d1(state, `UPDATE players SET hearts = 0, dead_day = 2 WHERE game_id = '${gid}' AND display_name = 'Dee'`);
  const eDead = nEvents(), dead = await mod("POST", "replay-action", { action: deadStrike });
  check("the actor is not living: 409 \"The player who struck is not living.\", the Blob keeps its heart; nothing written", dead.status === 409 && dead.data.error === "The player who struck is not living." && row(live).hearts === 1 && row(live).gone_day === null && nEvents() === eDead, dead.text);

  console.log("a player's strike, a stale plan, a locked day");
  const hurtBefore = d1(state, `SELECT hearts FROM players WHERE game_id = '${gid}' AND display_name = 'Bo'`)[0].hearts;
  d1(state, `INSERT INTO events (game_id, kind, text, created_at, day, phase, template, args, player_id) VALUES ('${gid}', 'player_struck', 'Ana struck Bo.', '2026-03-08T18:30:00.000Z', 3, 'day', 'playerStruck', json_object('by', '${pid("Ana")}', 'target', '${pid("Bo")}'), '${pid("Ana")}')`);
  const pStrike = d1(state, "SELECT MAX(id) AS id FROM events")[0].id, pPunches = punches();
  const pPlan = await mod("GET", `replay-action?action=${pStrike}`);
  check("a logged strike of a player replays too: the plan says kind strike_player, target Bo, and the hurtPlayer effect", pPlan.status === 200 && pPlan.data.action.kind === "strike_player" && pPlan.data.action.target === "Bo" && J(pPlan.data.effects.map((e) => e.type)) === J(["hurtPlayer"]), pPlan.text);
  d1(state, `INSERT INTO events (game_id, kind, text, created_at, day, phase) VALUES ('${gid}', 'moderator_notice', 'a line after the plan', '2026-03-08T19:00:00.000Z', 3, 'day')`);
  const eStale = nEvents(), stale = await mod("POST", "replay-action", { action: pStrike, seen_event: pPlan.data.seen_event });
  check("a History line written after the plan the operator saw: 409 \"board changed\", nothing written (a stale plan is never applied)", stale.status === 409 && /changed/.test(stale.data.error) && nEvents() === eStale, stale.text);
  setClock("2026-03-09T08:00:30.000Z");   // past the day's end, before the cron has locked it (107.1)
  const locked = await mod("POST", "replay-action", { action: pStrike });
  check("the day past its end: 409 \"processing a night\", nothing written", locked.status === 409 && /processing a night/.test(locked.data.error) && nEvents() === eStale, locked.text);
  setClock("2026-03-08T19:00:00.000Z");
  const pOk = await mod("POST", "replay-action", { action: pStrike });
  check("then it applies: Bo loses 1 heart, History says the moderator applied Ana's strike of Bo, and the day's strike count is unchanged", pOk.status === 200 && d1(state, `SELECT hearts FROM players WHERE game_id = '${gid}' AND display_name = 'Bo'`)[0].hearts === hurtBefore - 1 && pOk.data.history[0] === "The moderator applied Ana's strike of Bo again under today's rules (moderator ruling, 03-08)." && punches() === pPunches, pOk.text);
  d1(state, `INSERT INTO events (game_id, kind, text, created_at, day, phase, template, args, player_id) VALUES ('${gid}', 'creature_struck', 'Ana struck Blob.', '2026-03-08T18:40:00.000Z', 3, 'day', 'creatureStruck', '{}', '${pid("Ana")}')`);
  const bareId = d1(state, "SELECT MAX(id) AS id FROM events")[0].id, bare = await mod("POST", "replay-action", { action: bareId });
  check("an old strike line with no creature in its args is a 404, not a crash", bare.status === 404, bare.text);

  console.log("the script");
  const stubs = []; const fetchFn = async (url, opt = {}) => { stubs.push([opt.method ?? "GET", String(url)]); return fetch(url, opt); };
  const dryRun = await runScript({ slug: "slaying", api: A, token: TOKEN, action: deadStrike, apply: false, fetchFn });
  check("the script's dry run is one GET and no result; describe() prints who struck what, the effects and 'nothing written' wording", stubs.length === 1 && stubs[0][0] === "GET" && dryRun.result === null && describePlan(dryRun.plan).join("\n").includes("Dee") === true, J(stubs));
  const listed = await runScript({ slug: "slaying", api: A, token: TOKEN, list: "Ana", fetchFn });
  check("--list <player> asks for the list", /Ana/.test(describePlan(listed.plan).join("\n")) && String(stubs.at(-1)[1]).includes("list=Ana") && listed.plan.actions.some((a) => a.id === strikeId), J(listed.plan));
  const cli = spawnSync("node", ["scripts/replay-action.mjs", "slaying", "--list", "Ana"], { cwd: ROOT, encoding: "utf8", env: { ...process.env, PROMPTOCRACY_API: A, PROMPTOCRACY_MODERATOR_TOKEN_SLAYING: TOKEN } });
  check("the CLI --list prints the action id (exit 0)", cli.status === 0 && cli.stdout.includes(String(strikeId)), cli.stdout + cli.stderr);
  const cliApply = spawnSync("node", ["scripts/replay-action.mjs", "slaying", "--action", String(strikeId), "--apply"], { cwd: ROOT, encoding: "utf8", env: { ...process.env, PROMPTOCRACY_API: A, PROMPTOCRACY_MODERATOR_TOKEN_SLAYING: TOKEN } });
  check("--apply on the already-replayed action refuses itself (exit 1) and writes nothing", cliApply.status === 1 && /already/i.test(cliApply.stdout + cliApply.stderr) && score("Ana") === 3, cliApply.stdout + cliApply.stderr);
  const usage = spawnSync("node", ["scripts/replay-action.mjs", "slaying"], { cwd: ROOT, encoding: "utf8" });
  check("no --action and no --list is a usage error (exit 2)", usage.status === 2 && /usage/.test(usage.stderr), usage.stderr);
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
