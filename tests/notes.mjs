// Notes and comments (rule 805; capability `notes`, migration 0032; commission W12): a real `wrangler dev` on a throwaway LOCAL D1. The fixture game `noted` has rule 805 (a copy of the starter's:
// postNote answers null); the fixture game `mover` has no postNote rule, so it has no notes. A note or comment that names Gremlin is answered by him (rule 805.2) through a local stub of the model
// (tests/gremlin-stub.mjs; the live API is never called). Nothing here touches Cloudflare. Run: node tests/notes.mjs
import { createHash } from "node:crypto";
import { createStub } from "./gremlin-stub.mjs";
import { client, connect, createGame, d1, freePort, join, migrate, newState, startRulesStub, startServer, tool, ROOT, mcp } from "./lib.mjs";
import { readFileSync } from "node:fs";
import { answersNotes, namesGremlin } from "../src/lib/gremlin.js";

let pass = 0, fail = 0;
const check = (name, ok, detail = "") => { if (ok) { pass++; console.log(`  ok    ${name}`); } else { fail++; console.log(`  FAIL  ${name}${detail ? "  -> " + detail : ""}`); } };
check("namesGremlin: the word in any case, 's and punctuation count; gremlins, gremlinesque, empty and null do not",
  ["Gremlin?", "hey GREMLIN", "gremlin's turn", "(gremlin)", "ask the Gremlin."].every(namesGremlin) && !["gremlins", "Gremlinesque", "", null, undefined, "no one here"].some(namesGremlin));
check("answersNotes: true where the rulebook has the clause (the template and the fixture do), false where it does not, wherever the rule is numbered",
  answersNotes(readFileSync(ROOT + "/templates/RULES.md", "utf8")) && answersNotes(readFileSync(ROOT + "/tests/fixtures/games/noted/RULES.md", "utf8")) && answersNotes("**901.3** Gremlin answers a note or comment that names him.")
  && !answersNotes(readFileSync(ROOT + "/templates/RULES.md", "utf8").replace(/\*\*805\.2\*\*[^\n]*\n/, "")) && !answersNotes("") && !answersNotes(undefined)
  && answersNotes("**805.2**  Gremlin   answers a note or\ncomment that names him.") && answersNotes("**805.2** Gremlin answers a\tnote or comment that names him.")
  && !answersNotes("<!-- Gremlin answers a note or comment that names him -->") && !answersNotes("It is not so that Gremlin answers a note or comment that names him."));
const state = newState();
let srv, stub;
const { calls, stubState, stubModel } = createStub();
const MODEL_PORT = await freePort();
await new Promise((r) => stubModel.listen(MODEL_PORT, "127.0.0.1", r));
try {
  migrate(state);
  const cols = d1(state, "SELECT name FROM pragma_table_info('notes')").map((r) => r.name);
  check("migration 0032 makes notes (parent, author kind, player, body, day, at, hidden_at)", ["game_id", "parent_id", "author_kind", "player_id", "body", "day", "at", "hidden_at"].every((c) => cols.includes(c)), cols.join());
  stub = await startRulesStub(await freePort(), {
    "/busterbenson/noted/main/RULES.md": readFileSync(ROOT + "/tests/fixtures/games/noted/RULES.md", "utf8"),
    "/busterbenson/mover/main/RULES.md": readFileSync(ROOT + "/tests/fixtures/games/mover/RULES.md", "utf8"),
    // the fixture game `quiet` is `noted` without clause 805.2: notes (805.1) but nothing that lets Gremlin answer
    "/busterbenson/quiet/main/RULES.md": readFileSync(ROOT + "/tests/fixtures/games/quiet/RULES.md", "utf8"),
  });
  const gn = await createGame(state, { slug: "noted", name: "Noted", max: 6, rulesBase: stub.base, repo: "busterbenson/noted" });
  const gq = await createGame(state, { slug: "quiet", name: "Quiet", max: 6, rulesBase: stub.base, repo: "busterbenson/quiet" });
  const gm = await createGame(state, { slug: "mover", name: "Mover", max: 6, rulesBase: stub.base, repo: "busterbenson/mover" });
  d1(state, "CREATE TABLE IF NOT EXISTS dev_controls (key TEXT PRIMARY KEY, value TEXT)");
  const setClock = (iso) => d1(state, `INSERT INTO dev_controls (key, value) VALUES ('clock', '${iso}') ON CONFLICT (key) DO UPDATE SET value = excluded.value`);
  setClock("2026-03-08T19:00:00.000Z");
  const port = await freePort();
  const SITE = `http://127.0.0.1:${port}`;
  srv = await startServer(state, port, ["DEV_MODE=1", `SITE_URL=${SITE}`, `RULES_BASE_URL=${stub.base}`, "MODEL_API_KEY=stub-key-not-real", `MODEL_BASE_URL=http://127.0.0.1:${MODEL_PORT}`]);
  const A = srv.base;
  const gid = d1(state, "SELECT id FROM games WHERE slug = 'noted'")[0].id, mid = d1(state, "SELECT id FROM games WHERE slug = 'mover'")[0].id;
  const ana = await join(A, "noted", gn.code, { email: "ana@example.com", name: "Ana", color: "teal" });
  const bo = await join(A, "noted", gn.code, { email: "bo@example.com", name: "Bo", color: "cobalt" });
  const quin = await join(A, "quiet", gq.code, { email: "qu@example.com", name: "Qu", color: "jade" });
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

  console.log("Gremlin answers a note or comment that names him (rule 805.2)");
  const settled = async () => { for (let i = 0; i < 150; i++) { if (!d1(state, "SELECT 1 FROM agent_calls WHERE outcome = 'pending'").length) return; await new Promise((r) => setTimeout(r, 100)); } };
  const tcalls = (pid) => d1(state, `SELECT * FROM agent_calls WHERE game_id = '${gid}' AND player_id = '${pid}' AND purpose = 'thread' ORDER BY id`);
  const gremlins = () => rows().filter((r) => r.author_kind === "gremlin");
  const setCap = (n) => d1(state, `UPDATE games SET settings = json_set(settings, '$."gremlin.thread_replies_per_day"', ${n}) WHERE id = '${gid}'`);
  const model = () => calls.filter((c) => c.kind === "ticket");
  const m0 = model().length;
  {
    d1(state, "UPDATE games SET status = 'playing', day = 3, phase = 'open' WHERE slug = 'quiet'; INSERT INTO days (game_id, n, starts_at, ends_at, status, electorate) SELECT id, 3, '2026-03-08T08:00:00.000Z', '2026-03-09T08:00:00.000Z', 'open', 1 FROM games WHERE slug = 'quiet'");
    const qid = d1(state, "SELECT id FROM players WHERE game_id = (SELECT id FROM games WHERE slug = 'quiet')")[0].id;
    const q = await quin.post("/quiet/api/notes", { body: "Gremlin, SYNTH-T-REPLY are you there?" });
    await settled();
    check("a game with notes but no clause 805.2 in its rules: naming him is a plain note: 200, no model call, no reservation, no comment (the rule states the behaviour)",
      q.status === 200 && q.data.ok && model().length === m0 && d1(state, `SELECT COUNT(*) AS n FROM agent_calls WHERE player_id = '${qid}'`)[0].n === 0 && d1(state, "SELECT COUNT(*) AS n FROM notes WHERE author_kind = 'gremlin' AND game_id = (SELECT id FROM games WHERE slug = 'quiet')")[0].n === 0);
  }
  const plain = await ana.post("/noted/api/notes", { body: "SYNTH-T-REPLY a plain note, and gremlins in general are small" });
  await settled();
  check("a note that does not name him (and 'gremlins' does not) is posted and gets no answer: no model call, no reservation, no comment", plain.status === 200 && model().length === m0 && tcalls(anaId).length === 0 && gremlins().length === 0);
  const named = await ana.post("/noted/api/notes", { body: "Hey Gremlin, SYNTH-T-REPLY what does 402.1 say?" });
  const noteId = named.data.notes[0].id;
  await settled();
  const g1 = gremlins();
  check("a note that names him is answered: a gremlin comment under it, no player, reply_to = the note, day 3, the stub's words", named.status === 200 && g1.length === 1 && g1[0].parent_id === noteId && g1[0].reply_to === noteId && g1[0].player_id === null && g1[0].day === 3 && g1[0].body.includes("dragons"), JSON.stringify(g1));
  const t1 = tcalls(anaId);
  check("it counts as one of her messages to him: one thread-purpose call by Ana, ok, tokens and cost logged, no post text in the row", t1.length === 1 && t1[0].agent === "gremlin" && t1[0].outcome === "ok" && t1[0].cost_micro > 0 && t1[0].input_tokens > 0 && !JSON.stringify(t1[0]).includes("402.1"), JSON.stringify(t1));
  const asked = model().at(-1);
  check("the model was asked as designed: the {say, escalate} schema and nothing else, the Notes page told as where he is, her words fenced as data, the rulebook in the system prompt, no ticket",
    JSON.stringify(Object.keys(asked.body.output_config.format.schema.properties)) === JSON.stringify(["say", "escalate"]) && asked.sys.includes("The Notes page") && !asked.sys.includes("A ticket's discussion thread") && asked.lastText.includes('<player_text author="Ana">Hey Gremlin, SYNTH-T-REPLY what does 402.1 say?</player_text>') && !asked.lastText.includes("Ticket W") && asked.sys.includes("805.1"));
  const seen = (await visitor.get("/noted/api/notes")).data.notes.find((n) => n.id === noteId);
  check("the page shows his comment with the Gremlin author (no player), its reply_to, and nothing pending any more", seen.comments.length === 1 && seen.comments[0].author === "gremlin" && seen.comments[0].by === null && seen.comments[0].reply_to === noteId && seen.reply_pending === false);
  const bComment = await bo.post(`/noted/api/notes/${noteId}/comments`, { body: "GREMLIN, and what do you think, SYNTH-T-REPLY?" });
  await settled();
  const bId = d1(state, `SELECT id FROM notes WHERE player_id = '${boId}' AND parent_id = ${noteId}`)[0].id;
  const g2 = gremlins();
  check("a comment that names him (any case) is answered under its note: parent = the note (one level), reply_to = Bo's comment", bComment.status === 200 && g2.length === 2 && g2[1].parent_id === noteId && g2[1].reply_to === bId && tcalls(boId).length === 1, JSON.stringify(g2.at(-1)));
  const ctxText = model().at(-1).lastText;
  check("he was shown the note, the comments before it with who wrote each, and the comment to answer; nothing about any other note",
    ctxText.includes("The note it is under") && ctxText.includes('<player_text author="Ana">Hey Gremlin') && ctxText.includes("Gremlin: Free. I like dragons") && ctxText.includes('<player_text author="Bo">GREMLIN, and what do you think') && !ctxText.includes("a plain note") && !ctxText.includes(anaId) && !ctxText.includes("example.com"));
  d1(state, `INSERT INTO agent_calls (id, game_id, player_id, agent, purpose, model, outcome, cost_micro, reason, local_date, at) VALUES (9001, '${gid}', '${anaId}', 'gremlin', 'thread', 'claude-sonnet-5-5', 'pending', 0, 'N${noteId}', '2026-03-08', '2026-03-08T18:59:30.000Z'), (9002, '${gid}', '${anaId}', 'gremlin', 'thread', 'claude-sonnet-5-5', 'pending', 0, 'N${bId}', '2026-03-08', '2026-03-08T18:00:00.000Z')`);
  const pa = (await ana.get("/noted/api/notes")).data.notes.find((n) => n.id === noteId), pb = (await bo.get("/noted/api/notes")).data.notes.find((n) => n.id === noteId), pv = (await visitor.get("/noted/api/notes")).data.notes.find((n) => n.id === noteId);
  check("while a reservation is pending (a minute at most) the post is marked reply_pending, for the poster only; one a Worker restart left behind is not waited for",
    pa.reply_pending === true && pa.comments.find((c) => c.id === bId).reply_pending === false && pb.reply_pending === false && pv.reply_pending === false);
  d1(state, "DELETE FROM agent_calls WHERE id IN (9001, 9002)");

  stubState.script.push({ say: "Kicking this upstairs to Chalant.", escalate: { category: "ruling", reason: "Chalant, decide this." } });
  await ana.post("/noted/api/notes", { body: "Gremlin, is this a loophole?" });
  await settled();
  check("nothing is escalated from a note: his answer is posted, and no escalation row exists", gremlins().length === 3 && d1(state, "SELECT COUNT(*) AS n FROM escalations")[0].n === 0 && tcalls(anaId).at(-1).outcome === "ok" && tcalls(anaId).at(-1).reason === null, JSON.stringify(tcalls(anaId).at(-1)));
  const mBefore = model().length, gBefore = gremlins().length;
  await mod("/noted/api/moderator/notes", { body: "Gremlin, Chalant is writing at night." });
  await settled();
  check("Chalant's note that names him gets no answer (only a player's post does)", model().length === mBefore && gremlins().length === gBefore);

  stubState.script.push({ say: "" });
  await bo.post("/noted/api/notes", { body: "Gremlin, no answer needed" });
  await settled();
  check("'no reply' is an answer too: nothing is posted, and the call still counts", gremlins().length === gBefore && tcalls(boId).length === 2 && tcalls(boId).at(-1).reason === "no reply");

  {
    const day3 = d1(state, `SELECT ends_at FROM days WHERE game_id = '${gid}' AND n = 3`)[0].ends_at;
    stubState.before = () => setClock("2026-03-09T08:00:40.000Z");   // the clock passes midnight while the model thinks (107.1)
    const nLock = rows().length;
    await ana.post("/noted/api/notes", { body: "Gremlin, SYNTH-T-REPLY just before midnight" });
    await settled();
    setClock("2026-03-08T19:00:00.000Z");
    check("the lock stops his answer: a reply that lands after midnight is dropped (logged dropped), and the player's note stands", rows().length === nLock + 1 && gremlins().length === gBefore && tcalls(anaId).at(-1).outcome === "dropped" && day3 === "2026-03-09T08:00:00.000Z", JSON.stringify(tcalls(anaId).at(-1)));
    stubState.before = () => d1(state, "UPDATE notes SET hidden_at = 'x' WHERE body LIKE '%hide me%'");   // the moderator hides it while the model thinks
    await ana.post("/noted/api/notes", { body: "Gremlin, SYNTH-T-REPLY hide me" });
    await settled();
    check("a note the moderator hides while he is thinking gets no answer under it", gremlins().length === gBefore && tcalls(anaId).at(-1).outcome === "dropped");
    const cNote = noteId;
    stubState.before = () => d1(state, "UPDATE notes SET hidden_at = 'x' WHERE body LIKE '%hide this comment%'");
    await ana.post(`/noted/api/notes/${cNote}/comments`, { body: "Gremlin, SYNTH-T-REPLY hide this comment" });
    await settled();
    check("a COMMENT the moderator hides while he is thinking gets no answer either (the note stays shown)", gremlins().length === gBefore && tcalls(anaId).at(-1).outcome === "dropped" && !gremlins().some((r) => r.reply_to !== null && rows().find((x) => x.id === r.reply_to)?.hidden_at));
  }

  // the fixture game's cap is 6 a day (settings.json, gremlin.thread_replies_per_day): Ana has used 5 (the dropped ones count), Bo 2
  const capDate = tcalls(boId)[0].local_date;
  const sixth = await ana.post("/noted/api/notes", { body: "Gremlin, SYNTH-T-REPLY my fifth call" });
  await settled();
  check("the call that reaches the cap is still answered (the sixth of six)", sixth.status === 200 && tcalls(anaId).length === 6 && gremlins().length === gBefore + 1);
  const nModel = model().length, nG = gremlins().length;
  const atCap = await ana.post("/noted/api/notes", { body: "Gremlin, SYNTH-T-REPLY at my cap" });
  await settled();
  check("over the cap there is no answer and no error to the poster: 200, the note is posted, no model call, no new row, no comment",
    atCap.status === 200 && atCap.data.ok && !atCap.data.error && atCap.data.notes[0].body.includes("at my cap") && model().length === nModel && tcalls(anaId).length === 6 && gremlins().length === nG, JSON.stringify([atCap.status, model().length, nModel, tcalls(anaId).length, gremlins().length, nG]));
  for (const w of ["W3", "W4", "W5"]) d1(state, `INSERT INTO agent_calls (game_id, player_id, agent, purpose, model, outcome, cost_micro, reason, local_date, at) VALUES ('${gid}', '${boId}', 'gremlin', 'thread', 'claude-sonnet-5-5', 'ok', 0, '${w}', '${capDate}', '2026-03-08T18:00:00.000Z')`);
  const b5 = await bo.post("/noted/api/notes", { body: "Gremlin, SYNTH-T-REPLY after three ticket answers" });
  await settled();
  const nG2 = gremlins().length, b6 = await bo.post("/noted/api/notes", { body: "Gremlin, SYNTH-T-REPLY once more" });
  await settled();
  check("ticket discussions and notes share one counter: Bo's three ticket answers used three of his six, so his note after them is answered (the sixth) and the next is not",
    b5.status === 200 && b6.status === 200 && tcalls(boId).length === 6 && nG2 === nG + 1 && gremlins().length === nG2, JSON.stringify([tcalls(boId).length, nG, nG2, gremlins().length]));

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
  stubModel.close();
}
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
