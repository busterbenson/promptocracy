// Notes and comments (rule 805; capability `notes`, migration 0032; commission W12): a real `wrangler dev` on a throwaway LOCAL D1. The fixture game `noted` has rule 805 (a copy of the starter's:
// postNote answers null); the fixture game `mover` has no postNote rule, so it has no notes. Nothing here touches Cloudflare. Run: node tests/notes.mjs
import { createHash } from "node:crypto";
import { client, connect, createGame, d1, freePort, join, migrate, newState, startRulesStub, startServer, tool, ROOT, mcp } from "./lib.mjs";
import { readFileSync } from "node:fs";

let pass = 0, fail = 0;
const check = (name, ok, detail = "") => { if (ok) { pass++; console.log(`  ok    ${name}`); } else { fail++; console.log(`  FAIL  ${name}${detail ? "  -> " + detail : ""}`); } };
const state = newState();
let srv, stub;
try {
  migrate(state);
  const cols = d1(state, "SELECT name FROM pragma_table_info('notes')").map((r) => r.name);
  check("migration 0032 makes notes (parent, author kind, player, body, day, at, hidden_at)", ["game_id", "parent_id", "author_kind", "player_id", "body", "day", "at", "hidden_at"].every((c) => cols.includes(c)), cols.join());
  stub = await startRulesStub(await freePort(), {
    "/busterbenson/noted/main/RULES.md": readFileSync(ROOT + "/tests/fixtures/games/noted/RULES.md", "utf8"),
    "/busterbenson/mover/main/RULES.md": readFileSync(ROOT + "/tests/fixtures/games/mover/RULES.md", "utf8"),
  });
  const gn = await createGame(state, { slug: "noted", name: "Noted", max: 6, rulesBase: stub.base, repo: "busterbenson/noted" });
  const gm = await createGame(state, { slug: "mover", name: "Mover", max: 6, rulesBase: stub.base, repo: "busterbenson/mover" });
  d1(state, "CREATE TABLE IF NOT EXISTS dev_controls (key TEXT PRIMARY KEY, value TEXT)");
  const setClock = (iso) => d1(state, `INSERT INTO dev_controls (key, value) VALUES ('clock', '${iso}') ON CONFLICT (key) DO UPDATE SET value = excluded.value`);
  setClock("2026-03-08T19:00:00.000Z");
  const port = await freePort();
  const SITE = `http://127.0.0.1:${port}`;
  srv = await startServer(state, port, ["DEV_MODE=1", `SITE_URL=${SITE}`, `RULES_BASE_URL=${stub.base}`]);
  const A = srv.base;
  const gid = d1(state, "SELECT id FROM games WHERE slug = 'noted'")[0].id, mid = d1(state, "SELECT id FROM games WHERE slug = 'mover'")[0].id;
  const ana = await join(A, "noted", gn.code, { email: "ana@example.com", name: "Ana", color: "teal" });
  const bo = await join(A, "noted", gn.code, { email: "bo@example.com", name: "Bo", color: "cobalt" });
  const mo = await join(A, "mover", gm.code, { email: "mo@example.com", name: "Mo", color: "jade" });
  const visitor = client(A);
  const TOKEN = "mod-token-0123456789abcdefghij";
  d1(state, [
    `UPDATE games SET status = 'playing', day = 3, phase = 'open', moderator_token_hash = '${createHash("sha256").update(TOKEN).digest("hex")}' WHERE id = '${gid}'`,
    `INSERT INTO days (game_id, n, starts_at, ends_at, status, electorate) VALUES ('${gid}', 3, '2026-03-08T08:00:00.000Z', '2026-03-09T08:00:00.000Z', 'open', 2)`,
  ].join("; "));
  const anaId = d1(state, `SELECT id FROM players WHERE game_id = '${gid}' AND display_name = 'Ana'`)[0].id;
  const boId = d1(state, `SELECT id FROM players WHERE game_id = '${gid}' AND display_name = 'Bo'`)[0].id;
  const rows = (g = gid) => d1(state, `SELECT * FROM notes WHERE game_id = '${g}' ORDER BY id`);
  const mod = (path, body, token = TOKEN) => client(A).req("POST", path, body, token ? { authorization: `Bearer ${token}` } : {});

  console.log("a game with no postNote rule has no notes");
  const g404 = await visitor.get("/mover/api/notes"), p404 = await mo.post("/mover/api/notes", { body: "hi" }), c404 = await mo.post("/mover/api/notes/1/comments", { body: "hi" });
  check("mover: GET, POST and a comment are 404 'There are no notes in this game.'", [g404, p404, c404].every((r) => r.status === 404 && r.data.error === "There are no notes in this game."), JSON.stringify([g404.status, p404.status, c404.status]));
  const mg = await visitor.get("/mover/api/game");
  check("mover: /api/game says notes: false", mg.data.game.notes === false && mg.data.game.notes_count === 0);
  check("mover: the moderator route is 404 too (with a good token it would be; without one it is 401 first)", (await mod("/mover/api/moderator/notes", { body: "x" })).status === 401);

  console.log("noted: reading and posting");
  const ng = await visitor.get("/noted/api/game");
  check("noted: /api/game says notes: true, notes_count 0", ng.data.game.notes === true && ng.data.game.notes_count === 0);
  const v0 = await visitor.get("/noted/api/notes");
  check("a visitor can read: an empty list and can.post = Log in to post", v0.status === 200 && v0.data.notes.length === 0 && v0.data.next === null && v0.data.count === 0 && v0.data.can.post.allowed === false && v0.data.can.post.reason === "Log in to post.");
  check("a visitor can't post (401) and can't comment (401)", (await visitor.post("/noted/api/notes", { body: "x" })).status === 401 && (await visitor.post("/noted/api/notes/1/comments", { body: "x" })).status === 401 && rows().length === 0);
  const a1 = await ana.post("/noted/api/notes", { body: "Hello, see rule 402.1\nsecond line" });
  const n1 = a1.data.notes?.[0];
  check("Ana posts a note: 200, at the top, by Ana (name + colour), Day 3, her words kept, no comments", a1.status === 200 && a1.data.ok && n1.author === "player" && n1.by.name === "Ana" && n1.by.color.key === "teal" && n1.day === 3 && n1.body === "Hello, see rule 402.1\nsecond line" && n1.comments.length === 0 && a1.data.count === 1 && a1.data.can.post.allowed === true, JSON.stringify(a1.data).slice(0, 300));
  check("no player id and no email anywhere in the payload", !JSON.stringify(a1.data).includes(anaId) && !JSON.stringify(a1.data).includes("example.com") && !JSON.stringify(v0.data).includes(anaId));
  const v1 = await visitor.get("/noted/api/notes");
  check("a visitor now reads the same note (public)", v1.data.notes.length === 1 && v1.data.notes[0].id === n1.id && v1.data.notes[0].by.name === "Ana");
  const b1 = await bo.post("/noted/api/notes", { body: "Bo's note" });
  check("a second note goes above the first (newest first); /api/game counts 2", b1.data.notes[0].by.name === "Bo" && b1.data.notes[1].id === n1.id && (await visitor.get("/noted/api/game")).data.game.notes_count === 2);

  console.log("comments: one level");
  const c1 = await bo.post(`/noted/api/notes/${n1.id}/comments`, { body: "Bo replies" });
  const withC = c1.data.notes.find((n) => n.id === n1.id);
  check("Bo comments under Ana's note: 200, the comment is under it, by Bo, oldest first", c1.status === 200 && withC.comments.length === 1 && withC.comments[0].by.name === "Bo" && withC.comments[0].body === "Bo replies" && c1.data.count === 2);
  const c2 = await ana.post(`/noted/api/notes/${n1.id}/comments`, { body: "Ana answers" });
  check("a second comment lands after the first", c2.data.notes.find((n) => n.id === n1.id).comments.map((c) => c.by.name).join() === "Bo,Ana");
  const commentId = withC.comments[0].id;
  const cc = await ana.post(`/noted/api/notes/${commentId}/comments`, { body: "deeper" });
  check("a comment on a comment is 404 'There is no such note.' and writes nothing", cc.status === 404 && cc.data.error === "There is no such note." && rows().length === 4);
  const miss = await ana.post("/noted/api/notes/9999/comments", { body: "x" }), junk = await ana.post("/noted/api/notes/abc/comments", { body: "x" });
  check("a comment on a missing note, or on 'abc', is 404", miss.status === 404 && junk.status === 404);
  d1(state, `INSERT INTO notes (game_id, author_kind, body, at) VALUES ('${mid}', 'chalant', 'other game', 'x')`);
  const otherId = d1(state, `SELECT id FROM notes WHERE game_id = '${mid}'`)[0].id;
  check("a comment under another game's note is 404 and writes nothing", (await ana.post(`/noted/api/notes/${otherId}/comments`, { body: "x" })).status === 404 && rows().length === 4);
  let threw = "";
  try { d1(state, `INSERT INTO notes (game_id, parent_id, author_kind, body, at) VALUES ('${gid}', ${commentId}, 'chalant', 'deep', 'x')`); } catch (e) { threw = String(e.message || e); }
  check("the table itself refuses a comment on a comment (trigger), whatever writes it", /same game|constraint|ABORT/i.test(threw), threw);
  threw = "";
  try { d1(state, `INSERT INTO notes (game_id, parent_id, author_kind, body, at) VALUES ('${gid}', ${otherId}, 'chalant', 'cross', 'x')`); } catch (e) { threw = String(e.message || e); }
  check("and a comment under another game's note", /same game|constraint|ABORT/i.test(threw), threw);
  threw = "";
  try { d1(state, `INSERT INTO notes (game_id, author_kind, body, at) VALUES ('${gid}', 'player', 'no player', 'x')`); } catch (e) { threw = String(e.message || e); }
  check("a player post with no player is refused by a CHECK; so is a Gremlin post that names one", /CHECK|constraint/i.test(threw), threw);

  console.log("the text");
  const before = rows().length;
  const empty = await ana.post("/noted/api/notes", { body: "" }), ws = await ana.post("/noted/api/notes", { body: "  \n " }), long = await ana.post("/noted/api/notes", { body: "x".repeat(2001) }), none = await ana.post("/noted/api/notes", {});
  check("empty, whitespace-only, 2001 characters and no body are 400 and write nothing", [empty, ws, long, none].every((r) => r.status === 400) && rows().length === before, JSON.stringify([empty.data, long.data]));
  const exact = await ana.post("/noted/api/notes", { body: "y".repeat(2000) });
  check("exactly 2000 characters lands", exact.status === 200 && rows().length === before + 1);

  console.log("End turn does not stop a post; the midnight lock does; a finished game does");
  const end = await ana.post("/noted/api/end-turn", {});
  const afterEnd = await ana.post("/noted/api/notes", { body: "after end turn" });
  check("after Ana ends her turn she can still post and comment", end.status === 200 && afterEnd.status === 200 && (await ana.post(`/noted/api/notes/${n1.id}/comments`, { body: "still here" })).status === 200);
  setClock("2026-03-09T08:00:30.000Z");   // past the day's end, before the cron has locked it: the clock itself is the lock (107.1)
  const nLock = rows().length;
  const locked = await ana.post("/noted/api/notes", { body: "at midnight" }), lockedC = await bo.post(`/noted/api/notes/${n1.id}/comments`, { body: "at midnight" });
  const lv = await ana.get("/noted/api/notes");
  check("during the lock a note and a comment are 423 with processing_day 3 and write nothing", locked.status === 423 && locked.data.processing_day === 3 && lockedC.status === 423 && rows().length === nLock, JSON.stringify(locked.data));
  check("GET still reads, and can.post says locked with the lock's sentence", lv.status === 200 && lv.data.can.post.allowed === false && lv.data.can.post.locked === true && /3/.test(lv.data.can.post.reason), JSON.stringify(lv.data.can));
  const chalantLocked = await mod("/noted/api/moderator/notes", { body: "Chalant at night" });
  check("the moderator is not stopped by the lock: Chalant's note lands", chalantLocked.status === 200 && chalantLocked.data.ok && rows().at(-1).author_kind === "chalant" && rows().at(-1).player_id === null);
  setClock("2026-03-08T19:00:00.000Z");
  d1(state, `UPDATE games SET status = 'over' WHERE id = '${gid}'`);
  const over = await ana.post("/noted/api/notes", { body: "after the end" }), ov = await ana.get("/noted/api/notes"), overMod = await mod("/noted/api/moderator/notes", { body: "after the end" });
  check("a game that is over: a post is 409 'The game is over.' (and the moderator's too), reading still works", over.status === 409 && over.data.error === "The game is over." && overMod.status === 409 && ov.status === 200 && ov.data.can.post.reason === "The game is over.");
  d1(state, `UPDATE games SET status = 'playing' WHERE id = '${gid}'`);

  console.log("Chalant and the moderator's hide");
  const nope = await mod("/noted/api/moderator/notes", { body: "x" }, null), wrong = await mod("/noted/api/moderator/notes", { body: "x" }, "wrong-token-0123456789abcdef");
  check("no token and a wrong token are 401", nope.status === 401 && wrong.status === 401);
  const top = rows().filter((r) => r.parent_id === null && r.author_kind === "chalant").at(-1);
  const ch = await mod("/noted/api/moderator/notes", { body: "A comment from Chalant", note: n1.id });
  const chBad = await mod("/noted/api/moderator/notes", { body: "x", note: 99999 }), chEmpty = await mod("/noted/api/moderator/notes", { body: " " });
  const shown = (await visitor.get("/noted/api/notes")).data.notes;
  check("Chalant's note shows as Chalant (author chalant, by null); his comment goes under the note; a missing note is 404 and an empty body 400",
    ch.status === 200 && shown.find((n) => n.id === top.id).author === "chalant" && shown.find((n) => n.id === top.id).by === null && shown.find((n) => n.id === n1.id).comments.some((c) => c.author === "chalant" && c.body === "A comment from Chalant") && chBad.status === 404 && chEmpty.status === 400);
  const oddNote = await Promise.all(["1.5", true, "abc", 0].map((note) => mod("/noted/api/moderator/notes", { body: "x", note })));
  check("a moderator `note` that is not a whole id above 0 (1.5, true, 'abc', 0) is 404 and writes nothing", oddNote.every((r) => r.status === 404), JSON.stringify(oddNote.map((r) => r.status)));
  const hideTop = await mod(`/noted/api/moderator/notes/${top.id}/hide`, {}), hideAgain = await mod(`/noted/api/moderator/notes/${top.id}/hide`, {}), hideNone = await mod("/noted/api/moderator/notes/99999/hide", {}), hideNoTok = await mod(`/noted/api/moderator/notes/${n1.id}/hide`, {}, null);
  const afterHide = (await visitor.get("/noted/api/notes")).data;
  check("hiding takes the note off the page and out of the count; hiding again is fine; a missing note is 404; no token is 401 and hides nothing",
    hideTop.status === 200 && hideAgain.status === 200 && !afterHide.notes.some((n) => n.id === top.id) && hideNone.status === 404 && hideNoTok.status === 401 && d1(state, `SELECT hidden_at FROM notes WHERE id = ${n1.id}`)[0].hidden_at === null);
  check("a hidden note is still a row (reversible), and nobody can comment under it (404)", d1(state, `SELECT hidden_at FROM notes WHERE id = ${top.id}`)[0].hidden_at !== null && (await ana.post(`/noted/api/notes/${top.id}/comments`, { body: "x" })).status === 404);
  const cm = d1(state, `SELECT id FROM notes WHERE parent_id = ${n1.id} AND author_kind = 'chalant'`)[0].id;
  await mod(`/noted/api/moderator/notes/${cm}/hide`, {});
  check("a hidden comment is gone from its note", !(await visitor.get("/noted/api/notes")).data.notes.find((n) => n.id === n1.id).comments.some((c) => c.id === cm));

  console.log("pages");
  for (let i = 0; i < 32; i++) d1(state, `INSERT INTO notes (game_id, author_kind, body, day, at) VALUES ('${gid}', 'chalant', 'bulk ${i}', 3, '2026-03-08T0${i % 10}:00:00.000Z')`);
  const p1 = (await visitor.get("/noted/api/notes")).data;
  const p2 = (await visitor.get(`/noted/api/notes?before=${p1.next}`)).data;
  const ids = [...p1.notes, ...p2.notes].map((n) => n.id);
  check("30 notes a page, newest first, `next` is the last id; the next page continues with no overlap and no gap, and ends with next null", p1.notes.length === 30 && p1.next === p1.notes[29].id && ids.every((id, i) => i === 0 || id < ids[i - 1]) && new Set(ids).size === ids.length && p2.next === null && ids.length === p1.count, `${p1.notes.length} ${p2.notes.length} ${p1.count}`);
  check("a bad ?before (abc, 0, 1.5) is 400", (await Promise.all(["abc", "0", "1.5"].map((b) => visitor.get(`/noted/api/notes?before=${b}`)))).every((r) => r.status === 400));

  console.log("AI clients (MCP)");
  const tok = await connect(A, "noted", bo, SITE);
  const list = JSON.stringify((await mcp(A, "noted", tok.access_token, "tools/list", {})).data);
  check("a game with notes lists read_notes, post_note and comment_on_note", ["read_notes", "post_note", "comment_on_note"].every((n) => list.includes(`"${n}"`)));
  const pn = await tool(A, "noted", tok.access_token, "post_note", { body: "From my AI client." });
  check("post_note posts as the player", !pn.isError && /Posted your note/.test(pn.text) && d1(state, `SELECT body FROM notes WHERE player_id = '${boId}' ORDER BY id DESC LIMIT 1`)[0].body === "From my AI client.", pn.text);
  const topNote = d1(state, `SELECT id FROM notes WHERE player_id = '${boId}' ORDER BY id DESC LIMIT 1`)[0].id;
  const cn = await tool(A, "noted", tok.access_token, "comment_on_note", { note: topNote, body: "AI comment" });
  const rn = await tool(A, "noted", tok.access_token, "read_notes", {});
  check("comment_on_note comments as the player; read_notes returns the page with it", !cn.isError && /Posted your comment/.test(cn.text) && JSON.parse(rn.text).notes.find((n) => n.id === topNote).comments[0].body === "AI comment", cn.text);
  const bad = await tool(A, "noted", tok.access_token, "post_note", { body: " " }), bad2 = await tool(A, "noted", tok.access_token, "comment_on_note", { note: 987654, body: "x" });
  check("an empty post and a missing note are tool errors with the reason", bad.isError && /Write something/.test(bad.text) && bad2.isError && /no such note/.test(bad2.text));
  const mtok = await connect(A, "mover", mo, SITE), mt = await mcp(A, "mover", mtok.access_token, "tools/list", {});
  check("a game without notes lists none of the three tools", (() => { const l = JSON.stringify(mt.data); return l.includes("read_rules") && !["read_notes", "post_note", "comment_on_note"].some((n) => l.includes(n)); })());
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
