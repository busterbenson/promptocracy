// scripts/post-note.mjs (Chalant's post on the Notes page, rule 805.1) against a real `wrangler dev` on a LOCAL D1: the dry run (the default) prints what it would post and where
// and writes nothing; --apply posts a note, or a comment under --note N, through the moderator route as Chalant; an empty body, one over 2000 characters and a bad --note are refused
// before any call; a wrong token or a missing note is refused by the site and the script exits 1; the token is never printed. Run: node tests/post-note.mjs
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { createGame, d1, freePort, join, migrate, newState, startRulesStub, startServer, ROOT } from "./lib.mjs";
import { parseArgs, plan, BODY_MAX } from "../scripts/post-note.mjs";

let pass = 0, fail = 0;
const check = (name, ok, detail = "") => { if (ok) { pass++; console.log(`  ok    ${name}`); } else { fail++; console.log(`  FAIL  ${name}${detail ? "  -> " + detail : ""}`); } };

console.log("the pure parts");
check("args: the slug, --note, --body, --apply; --dry-run wins over --apply; a flag with no value, an unknown flag, no slug and two slugs are errors",
  (() => { const a = parseArgs(["rick", "--note", "4", "--body", "hi", "--apply"]); return a.slug === "rick" && a.note === "4" && a.body === "hi" && a.apply === true; })()
  && parseArgs(["rick", "--apply", "--dry-run"]).apply === false && !!parseArgs(["rick", "--body"]).error && !!parseArgs(["rick", "--wat"]).error && !!parseArgs(["--apply"]).error && !!parseArgs(["a", "b"]).error);
check("the plan trims the body as the route does and carries note only for a comment", plan({ slug: "r", body: "  hi \r\n" }).payload.body === "hi" && !("note" in plan({ slug: "r", body: "hi" }).payload) && plan({ slug: "r", body: "hi", note: "7" }).payload.note === 7);
check("a slug that is not a slug (a path, a query) is refused: the token goes to that URL", !!plan({ slug: "a/b", body: "hi" }).error && !!plan({ slug: "a?b", body: "hi" }).error && !plan({ slug: "rickshaw-1", body: "hi" }).error);
check("empty, whitespace-only, 2001 characters and a bad note id are refused; 2000 is fine", [plan({ slug: "r", body: "" }), plan({ slug: "r", body: " \n " }), plan({ slug: "r", body: "x".repeat(BODY_MAX + 1) }), ...["0", "-1", "1.5", "abc", ""].map((note) => plan({ slug: "r", body: "hi", note }))].every((p) => p.error) && !plan({ slug: "r", body: "x".repeat(BODY_MAX) }).error);

const TOKEN = "mod-token-0123456789abcdefghij";
const state = newState();
let srv = null, stub = null;
try {
  migrate(state);
  stub = await startRulesStub(await freePort(), { "/busterbenson/noted/main/RULES.md": readFileSync(ROOT + "/tests/fixtures/games/noted/RULES.md", "utf8") });
  const g = await createGame(state, { slug: "noted", name: "Noted", max: 6, rulesBase: stub.base, repo: "busterbenson/noted" });
  d1(state, "CREATE TABLE IF NOT EXISTS dev_controls (key TEXT PRIMARY KEY, value TEXT)");
  d1(state, "INSERT INTO dev_controls (key, value) VALUES ('clock', '2026-03-08T19:00:00.000Z') ON CONFLICT (key) DO UPDATE SET value = excluded.value");
  const port = await freePort();
  srv = await startServer(state, port, ["DEV_MODE=1", `SITE_URL=http://localhost:${port}`, `RULES_BASE_URL=${stub.base}`]);
  const gid = d1(state, "SELECT id FROM games WHERE slug = 'noted'")[0].id;
  const ana = await join(srv.base, "noted", g.code, { email: "ana@example.com", name: "Ana", color: "teal" });
  d1(state, `UPDATE games SET status = 'playing', day = 3, phase = 'open', moderator_token_hash = '${createHash("sha256").update(TOKEN).digest("hex")}' WHERE id = '${gid}'; INSERT INTO days (game_id, n, starts_at, ends_at, status, electorate) VALUES ('${gid}', 3, '2026-03-08T08:00:00.000Z', '2026-03-09T08:00:00.000Z', 'open', 1)`);
  const note = (await ana.post("/noted/api/notes", { body: "A note to comment under" })).data.notes[0].id;
  const rows = () => d1(state, `SELECT * FROM notes WHERE game_id = '${gid}' ORDER BY id`);
  const run = (args, token = TOKEN) => {
    const env = { PATH: process.env.PATH, PROMPTOCRACY_API: srv.base, ...(token ? { PROMPTOCRACY_MODERATOR_TOKEN_NOTED: token } : {}) };
    const r = spawnSync(process.execPath, ["scripts/post-note.mjs", ...args], { cwd: ROOT, env, encoding: "utf8", timeout: 60000 });
    return { code: r.status, out: r.stdout, err: r.stderr, all: r.stdout + r.stderr };
  };

  console.log("the dry run");
  const n0 = rows().length;
  const dry = run(["noted", "--body", "Day 3 is over.", "--note", String(note)]);
  check("a dry run (no --apply) prints where, as whom and the words, says nothing was posted, and writes nothing", dry.code === 0 && /a comment under note \d+, in noted \(14 characters\)/.test(dry.out) && dry.out.includes("Day 3 is over.") && /dry run: nothing posted/.test(dry.out) && rows().length === n0, dry.all);
  const dryNote = run(["noted", "--body", "A new note", "--dry-run", "--apply"]);
  check("--dry-run beats --apply; a new note says so; and it needs no token", dryNote.code === 0 && /a new note/.test(dryNote.out) && rows().length === n0 && !run(["noted", "--body", "x"], null).err);

  console.log("refused before any call");
  const bad = [["--body", ""], ["--body", "   "], ["--body", "x".repeat(2001)], ["--body", "hi", "--note", "0"], ["--body", "hi", "--note", "abc"], []].map((a) => run(["noted", ...a, "--apply"]));
  check("an empty body, an over-long one, a bad --note and no --body all exit 2 with the reason, and post nothing even with a good token", bad.every((r) => r.code === 2 && r.err.length > 0) && rows().length === n0, JSON.stringify(bad.map((r) => r.code)));
  const noTok = run(["noted", "--body", "hi", "--apply"], null);
  check("--apply with no token in the environment exits 2 and names the variable, not a value", noTok.code === 2 && /PROMPTOCRACY_MODERATOR_TOKEN_NOTED/.test(noTok.err) && rows().length === n0);

  console.log("--apply");
  const ap = run(["noted", "--body", "Day 3 is over.\nSecond line.", "--apply"]);
  const last = rows().at(-1);
  check("--apply posts a note as Chalant: author chalant, no player, no parent, the words kept; it says its id", ap.code === 0 && /posted note \d+/.test(ap.out) && last.author_kind === "chalant" && last.player_id === null && last.parent_id === null && last.body === "Day 3 is over.\nSecond line." && ap.out.includes(String(last.id)), ap.all);
  const cm = run(["noted", "--note", String(note), "--body", "A comment from Chalant.", "--apply"]);
  const lastC = rows().at(-1);
  check("--note N posts a comment under that note", cm.code === 0 && /posted comment \d+ under note/.test(cm.out) && lastC.parent_id === note && lastC.author_kind === "chalant" && lastC.body === "A comment from Chalant.", cm.all);
  const edge = run(["noted", "--body", "y".repeat(2000), "--apply"]);
  check("exactly 2000 characters goes through", edge.code === 0 && rows().at(-1).body.length === 2000);
  const n1 = rows().length;
  const wrong = run(["noted", "--body", "x", "--apply"], "wrong-token-0123456789abcdef"), missing = run(["noted", "--body", "x", "--note", "99999", "--apply"]);
  check("a wrong token (401) and a note that does not exist (404) exit 1 with the site's reason, and write nothing", wrong.code === 1 && /401/.test(wrong.err) && missing.code === 1 && /404/.test(missing.err) && rows().length === n1, wrong.err + missing.err);
  check("the token is never printed, on success or on failure", ![ap, cm, wrong, missing, noTok, dry].some((r) => r.all.includes(TOKEN) || r.all.includes("wrong-token-0123")));
} catch (e) {
  fail++;
  console.log("  FAIL  harness error:", e?.stack || e);
  if (srv) console.log(srv.log().slice(-2000));
} finally {
  await srv?.stop();
  await stub?.stop();
}
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
