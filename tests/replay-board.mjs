// Replaying a night whose board never ran (rule 107.6), over the real Worker: a real `wrangler dev` on a throwaway LOCAL D1 with the fixture game `warmed` (its rule 710 heals the weakest
// living player 2 hearts each night, rule 712 places a Shade under the first living player: TEST FIXTURES). The night runs for real once; the test then puts night 1 back as if its board
// had failed (days.board_at empty, its night History and the Shade gone, Bo at 2 hearts again) and calls the moderator route `replay-board`: the fixture rules' effects land, board_at is
// set, the History line comes first, a second call is a 409, a night that is not past is refused, and no token is a 401. Also the operator script (dry run, refusal, the POST it sends).
// Run: node tests/replay-board.mjs. LOCAL D1 only; the clock is a dev_controls row; nothing here reaches production.
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { ROOT, createGame, d1, freePort, join, migrate, newState, startRulesStub, startServer } from "./lib.mjs";
import { describe as describePlan, run as runScript } from "../scripts/replay-board.mjs";

let pass = 0, fail = 0;
const check = (name, ok, detail = "") => { if (ok) { pass++; console.log(`  ok    ${name}`); } else { fail++; console.log(`  FAIL  ${name}${detail ? "  -> " + detail : ""}`); } };
const J = JSON.stringify;
const TOKEN = "replay-token-0123456789abcdefgh";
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
  for (const [n, c] of [["Ana", "teal"], ["Bo", "cobalt"], ["Cy", "jade"], ["Dee", "vermilion"]]) await join(A, "warmed", g.code, { email: `${n.toLowerCase()}@example.com`, name: n, color: c });
  d1(state, `UPDATE games SET status = 'playing', moderator_token_hash = '${createHash("sha256").update(TOKEN).digest("hex")}' WHERE id = '${gid}'`);
  await (await fetch(`${A}/warmed/api/day`)).text();   // opens day 1
  const hearts = (n) => d1(state, `SELECT hearts FROM players WHERE game_id = '${gid}' AND display_name = '${n}'`)[0].hearts;
  const setHearts = (n, h) => d1(state, `UPDATE players SET hearts = ${h} WHERE game_id = '${gid}' AND display_name = '${n}'`);
  const day = (n) => d1(state, `SELECT n, status, board_at FROM days WHERE game_id = '${gid}' AND n = ${n}`)[0];
  const shades = () => d1(state, `SELECT COUNT(*) AS n FROM structures WHERE game_id = '${gid}'`)[0].n;
  const nightLines = (n) => d1(state, `SELECT kind, text, day, phase, night_seq FROM events WHERE game_id = '${gid}' AND day = ${n} AND phase = 'night' ORDER BY night_seq, id`);
  const cron = async () => { const r = await fetch(`${A}/__scheduled?cron=*/5+*+*+*+*`, { signal: AbortSignal.timeout(30000) }); await r.text(); return r.status; };
  const mod = (method, path, body, token = TOKEN) => (async () => {
    const go = () => fetch(`${A}/warmed/api/moderator/${path}`, { method, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body ? { "content-type": "application/json" } : {}) }, body: body ? J(body) : undefined, signal: AbortSignal.timeout(30000) });
    const r = await go().catch(() => go());
    return { status: r.status, data: await r.json().catch(() => null) };
  })();
  const NOTICE = "Night 1's board didn't run on time. The moderator ran it now.";

  console.log("night 1 runs for real, then is put back as if its board had failed");
  setHearts("Ana", 3); setHearts("Bo", 2); setHearts("Cy", 3); setHearts("Dee", 3);
  setClock("2026-03-09T07:00:05.000Z");
  await cron();
  check("the night ran: day 2 is open, night 1's board_at is set, Bo was healed and a Shade was placed", d1(state, `SELECT day FROM games WHERE id = '${gid}'`)[0].day === 2 && !!day(1).board_at && hearts("Bo") === 3 && shades() === 1, J([day(1), hearts("Bo"), shades()]));
  const ranAt = day(1).board_at;
  const done = await mod("POST", "replay-board", { day: 1 });
  check("a night whose board already ran is refused: 409 \"Night 1's board already ran.\", nothing written", done.status === 409 && done.data.error === "Night 1's board already ran." && day(1).board_at === ranAt && shades() === 1 && !nightLines(1).some((l) => l.kind === "moderator_notice"), J(done));
  d1(state, `UPDATE days SET board_at = NULL WHERE game_id = '${gid}' AND n = 1; DELETE FROM events WHERE game_id = '${gid}' AND day = 1 AND phase = 'night'; DELETE FROM structures WHERE game_id = '${gid}'; UPDATE creatures SET gone_day = 1 WHERE game_id = '${gid}'`);
  setHearts("Bo", 2);
  // Dee died on day 1; the fixture's ghost wait (settings.json) is 3 days (rule 603.3: she rises once deadDay + wait <= the night's day). Night 1 must not raise her (1 + 3 > 1). The game is put on day 4 below (the
  // missed night is found long after), where she would rise if the replay ran with the game's day instead of the night's (1 + 3 <= 4).
  d1(state, `UPDATE players SET hearts = 0, dead_day = 1, ghost_day = NULL WHERE game_id = '${gid}' AND display_name = 'Dee'`);
  const dee = () => d1(state, `SELECT dead_day, ghost_day FROM players WHERE game_id = '${gid}' AND display_name = 'Dee'`)[0];
  check("the fixture is a missed night: board_at empty, no night History, no Shade, Bo at 2", day(1).board_at === null && nightLines(1).length === 0 && shades() === 0 && hearts("Bo") === 2);

  console.log("refusals write nothing");
  const before = J([day(1), day(2), shades(), hearts("Bo"), nightLines(1).length]);
  const none = await mod("POST", "replay-board", { day: 1 }, null), wrong = await mod("POST", "replay-board", { day: 1 }, "wrong-token-0123456789abcdefgh"), noGet = await mod("GET", "replay-board?day=1", null, null);
  check("no token and a wrong token are 401 (the POST and the dry run)", none.status === 401 && wrong.status === 401 && noGet.status === 401, J([none.status, wrong.status, noGet.status]));
  const cur = await mod("POST", "replay-board", { day: 2 }), fut = await mod("POST", "replay-board", { day: 9 });
  check("the current day and a future day are not past nights: 409 each", cur.status === 409 && /not a past night/.test(cur.data.error) && fut.status === 409 && /not a past night/.test(fut.data.error), J([cur, fut]));
  const bad = await Promise.all([{}, { day: "x" }, { day: 0 }, { day: 1.5 }].map((b) => mod("POST", "replay-board", b)));
  check("no day, a word, 0 and a fraction are 400", bad.every((r) => r.status === 400), J(bad.map((r) => r.status)));
  check("none of that wrote anything", J([day(1), day(2), shades(), hearts("Bo"), nightLines(1).length]) === before);

  // the night is found missed three days on: the game is on day 4, open (a copy of day 2's row)
  d1(state, `INSERT INTO days (game_id, n, starts_at, ends_at, status) SELECT game_id, 4, starts_at, ends_at, 'open' FROM days WHERE game_id = '${gid}' AND n = 2; UPDATE games SET day = 4 WHERE id = '${gid}'`);
  console.log("a day that is locked or processing: the midnight writer owns the board");
  for (const st of ["locked", "processing"]) {
    d1(state, `UPDATE days SET status = '${st}' WHERE game_id = '${gid}' AND n = 4`);
    const r = await mod("POST", "replay-board", { day: 1 }), q = await mod("GET", "replay-board?day=1");
    check(`day 4 ${st}: 409 "The game is processing a night; replay after it opens.", and the dry run says it cannot run; nothing written`, r.status === 409 && r.data.error === "The game is processing a night; replay after it opens." && q.data.can_run === false && q.data.problem === r.data.error && day(1).board_at === null && shades() === 0 && nightLines(1).length === 0, J([r, q.data]));
  }
  d1(state, `UPDATE days SET status = 'open' WHERE game_id = '${gid}' AND n = 4`);
  // The clock is past the day's end but nothing has locked it yet (the cron has not caught up): the flags say open, the midnight lock (rule 107.1) says no.
  const endsAt = d1(state, `SELECT ends_at FROM days WHERE game_id = '${gid}' AND n = 4`)[0].ends_at, clockWas = "2026-03-09T07:00:05.000Z";
  setClock(new Date(Date.parse(endsAt) + 60_000).toISOString());
  const late = await mod("POST", "replay-board", { day: 1 }), lateDry = await mod("GET", "replay-board?day=1");
  check("the clock past day 4's ends_at with every flag still open: 409 \"The game is processing a night; replay after it opens.\", the dry run cannot run, nothing written",
    late.status === 409 && late.data.error === "The game is processing a night; replay after it opens." && lateDry.data.can_run === false && day(1).board_at === null && shades() === 0 && nightLines(1).length === 0 && d1(state, `SELECT status FROM days WHERE game_id = '${gid}' AND n = 4`)[0].status === "open", J([late, lateDry.data]));
  setClock(clockWas);
  console.log("the dry run reads only");
  const dry = await mod("GET", "replay-board?day=1");
  const seenEvent = dry.data?.seen_event;
  check("it says the board is empty, can run, and how many statements (the heal, its line, the Shade, its line, board_at...)", dry.status === 200 && dry.data.applied === false && dry.data.board_at === null && dry.data.can_run === true && dry.data.statements >= 4 && dry.data.game_day === 4, J(dry));
  check("and wrote nothing: board_at still empty, Bo at 2, no Shade", day(1).board_at === null && hearts("Bo") === 2 && shades() === 0 && nightLines(1).length === 0);
  const cli = spawnSync("node", ["scripts/replay-board.mjs", "warmed", "1"], { cwd: ROOT, encoding: "utf8", env: { ...process.env, PROMPTOCRACY_API: A, PROMPTOCRACY_MODERATOR_TOKEN_WARMED: TOKEN } });
  check("the script's default is the dry run: it prints board_at and what would happen, writes nothing (exit 0)", cli.status === 0 && /night 1: board_at is empty/.test(cli.stdout) && /would run night 1's board now: \d+ statements/.test(cli.stdout) && /dry run: nothing written/.test(cli.stdout) && day(1).board_at === null && shades() === 0, cli.stdout + cli.stderr);
  const usage = spawnSync("node", ["scripts/replay-board.mjs", "warmed"], { cwd: ROOT, encoding: "utf8" }), notoken = spawnSync("node", ["scripts/replay-board.mjs", "warmed", "1"], { cwd: ROOT, encoding: "utf8", env: { ...process.env, PROMPTOCRACY_MODERATOR_TOKEN_WARMED: "" } });
  check("it needs a slug, a day and its token (exit 2, nothing sent)", usage.status === 2 && notoken.status === 2 && /no PROMPTOCRACY_MODERATOR_TOKEN_WARMED/.test(notoken.stderr));
  const sent = [];
  const fake = async (url, o) => { sent.push([o?.method || "GET", url, o?.body]); return new Response(J(o?.method === "POST" ? { applied: true, day: 1, statements: 3, history: [] } : { applied: false, day: 1, board_at: null, game_day: 2, can_run: true, problem: null, statements: 3 }), { status: 200 }); };
  await runScript({ slug: "warmed", api: "https://x.test", token: TOKEN, day: 1, apply: true, fetchFn: fake });
  const noRun = await runScript({ slug: "warmed", api: "https://x.test", token: TOKEN, day: 1, apply: true, fetchFn: async () => new Response(J({ day: 1, board_at: "t", game_day: 2, can_run: false, problem: "Night 1's board already ran." })) });
  check("--apply asks first, then POSTs {day} to /warmed/api/moderator/replay-board; a plan that cannot run is not POSTed", J(sent.map((s) => s[0])) === J(["GET", "POST"]) && sent[1][1] === "https://x.test/warmed/api/moderator/replay-board" && sent[1][2] === J({ day: 1 }) && noRun.refused === true && describePlan(noRun.plan)[1] === "NOT run: Night 1's board already ran.", J([sent, noRun]));

  console.log("a player's write between the read and the batch: all or nothing");
  // A player writes (every player write leaves a day-phase line in its own batch) after the read the replay was built from: the replay is a 409 and changes nothing, even its History line.
  d1(state, `INSERT INTO events (game_id, kind, text, created_at, day, phase) VALUES ('${gid}', 'moved', 'Ana moved.', '2026-03-09T07:00:09.000Z', 2, 'day')`);
  const raced = await mod("POST", "replay-board", { day: 1, seen_event: seenEvent });
  check("it is refused 409 \"The board changed while replaying; run it again.\" and nothing changed: board_at empty, Bo at 2, no Shade, no night History", raced.status === 409 && raced.data.error === "The board changed while replaying; run it again." && day(1).board_at === null && hearts("Bo") === 2 && shades() === 0 && nightLines(1).length === 0, J(raced));
  // A night's board of another night (midnight's, or another replay) writes night-phase lines: those count too.
  const dry1b = await mod("GET", "replay-board?day=1");
  d1(state, `INSERT INTO events (game_id, kind, text, created_at, day, phase, night_seq) VALUES ('${gid}', 'bit', 'Someone was bitten.', '2026-03-09T07:00:10.000Z', 3, 'night', 1)`);
  const racedNight = await mod("POST", "replay-board", { day: 1, seen_event: dry1b.data.seen_event });
  check("a night-phase line after the read (another night's board) is a 409 too, and nothing changed", racedNight.status === 409 && racedNight.data.error === "The board changed while replaying; run it again." && day(1).board_at === null && hearts("Bo") === 2 && shades() === 0 && nightLines(1).length === 0, J(racedNight));
  const dry2 = await mod("GET", "replay-board?day=1");
  check("the dry run shows the newer line (seen_event moves on), so running it again replays the board as it stands", dry2.data.seen_event > seenEvent, J([seenEvent, dry2.data.seen_event]));

  console.log("the replay");
  const ran = await mod("POST", "replay-board", { day: 1 });
  check("the route answers 200 with what it applied: the statement count, board_at and the History lines (the notice first)", ran.status === 200 && ran.data.applied === true && ran.data.day === 1 && ran.data.statements === dry.data.statements && !!ran.data.board_at && ran.data.history[0] === NOTICE && ran.data.history.length >= 3, J(ran));
  check("night 1 is replayed as night 1: Dee (died day 1, wait 3) does NOT rise on it (the game is on day 4, where she would), and History has no 'rose' line", dee().ghost_day === null && !nightLines(1).some((l) => l.kind === "rose"), J([dee(), nightLines(1)]));
  check("night 1's board_at is set", !!day(1).board_at && day(1).board_at === ran.data.board_at, J(day(1)));
  check("the fixture rules' effects landed: Bo is back at 3 hearts and the Shade stands (one row)", hearts("Bo") === 3 && shades() === 1, J([hearts("Bo"), shades()]));
  const lines = nightLines(1);
  check("the History line is first in night 1's order (day 1, phase night, no player), then the board's own lines (healed, placed)", lines[0]?.kind === "moderator_notice" && lines[0].text === NOTICE && lines[0].night_seq === 1 && lines.some((l) => l.kind === "healed") && lines.some((l) => l.kind === "placed") && lines.filter((l) => l.kind === "moderator_notice").length === 1, J(lines));
  const after = J([day(1), shades(), hearts("Bo"), lines.length]);
  const again = await mod("POST", "replay-board", { day: 1 });
  check("a second call is 409 \"Night 1's board already ran.\" and changes nothing (one notice, one Shade, Bo still 3)", again.status === 409 && again.data.error === "Night 1's board already ran." && J([day(1), shades(), hearts("Bo"), nightLines(1).length]) === after, J(again));
  const cliAgain = spawnSync("node", ["scripts/replay-board.mjs", "warmed", "1", "--apply"], { cwd: ROOT, encoding: "utf8", env: { ...process.env, PROMPTOCRACY_API: A, PROMPTOCRACY_MODERATOR_TOKEN_WARMED: TOKEN } });
  check("the script's --apply on a night that already ran refuses itself (exit 1), writing nothing", cliAgain.status === 1 && /NOT run: Night 1's board already ran\./.test(cliAgain.stdout) && J([day(1), shades(), nightLines(1).length]) === J([day(1), 1, lines.length]), cliAgain.stdout + cliAgain.stderr);
  d1(state, `UPDATE games SET day = 2 WHERE id = '${gid}'; DELETE FROM days WHERE game_id = '${gid}' AND n = 4`);
  await cron();
  check("the next midnight cron does not run night 1 again either", shades() === 1 && nightLines(1).filter((l) => l.kind === "healed").length === 1);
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
