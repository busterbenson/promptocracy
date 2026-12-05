// Notes and comments (rule 805; capability `notes`, migration 0032; commission W12). A game has them only when one of its rules answers the postNote hook (hasNotes); every route answers
// 404 "There are no notes in this game." otherwise. The site stores and shows the posts; the game's rules only decide which players may post (rule code never reads a post).
//   GET  /<slug>/api/notes[?before=<id>]       PUBLIC, like a ticket's discussion: {notes: [{id, author, by, body, day, at, comments: [...]}], next, count, can: {post: {allowed, reason?, locked?}}}.
//                                              30 notes a page, newest first; each note's comments oldest first; hidden posts left out. `by` is {name, color} for a player, null for Gremlin or Chalant. Never a player id or email.
//   GET  /<slug>/api/notes/<id>                PUBLIC: one note with every comment, {note: {id, author, by, body, day, at, comments: [...]}, can: {post}} (`can` is whether the viewer may COMMENT on it); 404 for a note
//                                              that is not there, is a comment, or is hidden. The newsletter's issue reads its comments this way (its Gremlin note, migration 0040).
//   POST /<slug>/api/notes {body}              a signed-in player leaves a note (1..2000 characters). A note or comment that names Gremlin is answered by him (rule 805.2, src/lib/thread.ts): the
//                                              answer lands later as a `gremlin` comment under the note (`reply_to` = the post he answers); until then the poster's page marks that post `reply_pending`.
//   POST /<slug>/api/notes/<id>/comments {body}  a comment under a note: one level, no comment on a comment.
//   POST /<slug>/api/moderator/notes {body, note?}   Chalant's note, or a comment under `note` (bearer token; the midnight lock does not stop him, the night works then).
//   POST /<slug>/api/moderator/notes/<id>/hide        the moderator hides a note or comment (rule 805.3); soft, reversible by hand (hidden_at).
// A player's post goes through the same checks in this order: sign-in, hasNotes, the text, the rule's postNote, the midnight lock (rule 107.1, read here and again inside the INSERT so a post that
// races midnight cannot land after it). End turn does not stop a post. A game that is over does (409).
import { getPlayer } from "../lib/auth";
import { clockNow, isLocked, loadToday, lockMessage } from "../lib/day";
import { lockOpenBinds, lockOpenSql } from "../lib/day-gate.js";
import { checkPostNote, hasNotes, lightContext } from "../engine/host";
import { PENDING_SHOWN_MS, finishNoteReply, reserveNoteReply } from "../lib/thread";
import { readPost } from "../lib/tickets.js";
import { refusalBody } from "../lib/turn";
import { authorized } from "./api-moderator";
import { Ctx, Env, colorOf, json, nowIso, readJson } from "../lib/util";

const PAGE = 30;
const NONE = "There are no notes in this game.";
const noNotes = () => json({ error: NONE }, 404);

/** The id in a path or a query: a whole number above 0, or null. @rule 805.1 */
const asId = (raw: unknown): number | null => (typeof raw === "string" && /^\d{1,9}$/.test(raw) && Number(raw) > 0 ? Number(raw) : null);

/** Whether this viewer may post, with the reason when not (what the form shows beside a disabled button). Never throws on a rule that fails: that is a refusal too. @rule 805.1, 107.1 */
async function canPost(env: Env, game: any, player: any, nowMs: number, post: { kind: "note" } | { kind: "comment"; note: number; to: string } = { kind: "note" }): Promise<{ allowed: boolean; reason?: string; locked?: boolean }> {
  if (!player) return { allowed: false, reason: "Log in to post." };
  if (game.status === "over") return { allowed: false, reason: "The game is over." };
  const { game: g, day } = await loadToday(env, game, nowMs);
  if (g.status === "playing" && day && isLocked(g, day, nowMs)) return { allowed: false, reason: lockMessage(day.n), locked: true };
  const r = checkPostNote(g, lightContext(g, undefined, player as any), { ref: player.id }, post);
  return "error" in r ? { allowed: false, reason: r.error } : { allowed: true };
}

/** One post as the page shows it. Never a player id. `reply_pending`: Gremlin is answering this post (the viewer's own, 805.2). @rule 805.1, 805.2 */
const shape = (r: any, pending: Set<number>) => ({
  id: r.id,
  author: r.author_kind,
  by: r.author_kind === "player" && r.name ? { name: r.name, color: colorOf(r.color) } : null,
  body: r.body,
  day: r.day,
  at: r.at,
  reply_to: r.reply_to ?? null,
  reply_pending: pending.has(r.id),
});

/** The viewer's own posts Gremlin is answering right now: reservations of the last minute still pending, keyed "N<post id>". Nobody else's, and no player text. @rule 805.2 */
async function pendingFor(env: Env, game: any, player: any, nowMs: number): Promise<Set<number>> {
  if (!player) return new Set();
  const rows = (await env.DB.prepare("SELECT reason FROM agent_calls WHERE game_id = ? AND player_id = ? AND agent = 'gremlin' AND purpose = 'thread' AND outcome = 'pending' AND reason LIKE 'N%' AND at > ?")
    .bind(game.id, player.id, nowIso(nowMs - PENDING_SHOWN_MS)).all()).results as any[];
  return new Set(rows.map((r) => Number(String(r.reason).slice(1))).filter((n) => n > 0));
}

/** The page of notes: the newest top-level notes first, each with every comment. @rule 805.1 */
async function view(env: Env, game: any, player: any, nowMs: number, before: number | null) {
  const rows = (await env.DB.prepare(
    `SELECT n.id, n.author_kind, n.body, n.day, n.at, p.display_name AS name, p.color FROM notes n LEFT JOIN players p ON p.game_id = n.game_id AND p.id = n.player_id
     WHERE n.game_id = ? AND n.parent_id IS NULL AND n.hidden_at IS NULL AND n.id < ? ORDER BY n.id DESC LIMIT ?`,
  ).bind(game.id, before ?? 2 ** 53 - 1, PAGE + 1).all()).results as any[];
  const shown = rows.slice(0, PAGE);
  const pending = await pendingFor(env, game, player, nowMs);
  const comments = shown.length ? ((await env.DB.prepare(
    `SELECT n.id, n.parent_id, n.reply_to, n.author_kind, n.body, n.day, n.at, p.display_name AS name, p.color FROM notes n LEFT JOIN players p ON p.game_id = n.game_id AND p.id = n.player_id
     WHERE n.game_id = ? AND n.hidden_at IS NULL AND n.parent_id IN (${shown.map(() => "?").join(",")}) ORDER BY n.id`,
  ).bind(game.id, ...shown.map((r) => r.id)).all()).results as any[]) : [];
  const count = ((await env.DB.prepare("SELECT COUNT(*) AS n FROM notes WHERE game_id = ? AND parent_id IS NULL AND hidden_at IS NULL").bind(game.id).first()) as any).n as number;
  return {
    notes: shown.map((r) => ({ ...shape(r, pending), comments: comments.filter((c) => c.parent_id === r.id).map((c) => shape(c, pending)) })),
    next: rows.length > PAGE ? shown[shown.length - 1].id : null,
    count,
    can: { post: await canPost(env, game, player, nowMs) },
  };
}

/** GET /api/notes/<id> (ctx.params.id): one shown note, its shown comments, and whether this viewer may comment. @rule 805.1 */
export const one = async (ctx: Ctx) => {
  const { env } = ctx, game = ctx.data.game!;
  if (!hasNotes(game)) return noNotes();
  const id = asId(ctx.params.id);
  const row: any = id === null ? null : await env.DB.prepare(
    `SELECT n.id, n.author_kind, n.player_id, n.body, n.day, n.at, p.display_name AS name, p.color FROM notes n LEFT JOIN players p ON p.game_id = n.game_id AND p.id = n.player_id
     WHERE n.id = ? AND n.game_id = ? AND n.parent_id IS NULL AND n.hidden_at IS NULL`,
  ).bind(id, game.id).first();
  if (!row) return json({ error: "There is no such note." }, 404);
  const nowMs = await clockNow(env);
  const player = await getPlayer(env, ctx.request, game);
  const pending = await pendingFor(env, game, player, nowMs);
  const comments = (await env.DB.prepare(
    `SELECT n.id, n.reply_to, n.author_kind, n.body, n.day, n.at, p.display_name AS name, p.color FROM notes n LEFT JOIN players p ON p.game_id = n.game_id AND p.id = n.player_id
     WHERE n.game_id = ? AND n.hidden_at IS NULL AND n.parent_id = ? ORDER BY n.id`,
  ).bind(game.id, row.id).all()).results as any[];
  const to = row.author_kind === "player" ? row.player_id : row.author_kind;
  return json({ note: { ...shape(row, pending), comments: comments.map((c) => shape(c, pending)) }, can: { post: await canPost(env, game, player, nowMs, { kind: "comment", note: row.id, to }) } });
};

/** @rule 805.1 */
export const get = async (ctx: Ctx) => {
  const game = ctx.data.game!;
  if (!hasNotes(game)) return noNotes();
  const raw = new URL(ctx.request.url).searchParams.get("before");
  const before = raw === null ? null : asId(raw);
  if (raw !== null && before === null) return json({ error: "That is not a note." }, 400);
  const nowMs = await clockNow(ctx.env);
  return json(await view(ctx.env, game, await getPlayer(ctx.env, ctx.request, game), nowMs, before));
};

/** What an insert that landed nothing means: the note is gone, the game is over, or the lock closed. @rule 805.1, 107.1 */
async function whyNot(env: Env, game: any, parent: number | null, nowMs: number) {
  const { game: g, day } = await loadToday(env, game, nowMs);
  if (parent !== null) {
    const p = await env.DB.prepare("SELECT 1 AS ok FROM notes WHERE id = ? AND game_id = ? AND parent_id IS NULL AND hidden_at IS NULL").bind(parent, game.id).first();
    if (!p) return json({ error: "There is no such note." }, 404);
  }
  if (g.status === "over") return json({ error: "The game is over." }, 409);
  const n = day?.n ?? g.day;
  return json(refusalBody({ status: 423, error: lockMessage(n), processing_day: n }), 423);
}

/** The guarded INSERT: lands only while the game is not over, the lock is open and (for a comment) the parent is a shown note of this game. A player-kind post passes the lock; `locked: false` is the moderator's. @rule 805.1, 107.1 */
function insert(env: Env, game: any, o: { parent: number | null; kind: "player" | "chalant"; playerId: string | null; body: string; nowMs: number; locked: boolean }) {
  const parent = o.parent === null ? "" : "AND EXISTS (SELECT 1 FROM notes n WHERE n.id = ? AND n.game_id = g.id AND n.parent_id IS NULL AND n.hidden_at IS NULL)";
  const lock = o.locked ? `AND ${lockOpenSql}` : "";
  const binds: unknown[] = [o.parent, o.kind, o.playerId, o.body, nowIso(o.nowMs), game.id];
  if (o.parent !== null) binds.push(o.parent);
  if (o.locked) binds.push(...lockOpenBinds(o.nowMs));
  return env.DB.prepare(`INSERT INTO notes (game_id, parent_id, author_kind, player_id, body, day, at) SELECT g.id, ?, ?, ?, ?, NULLIF(g.day, 0), ? FROM games g WHERE g.id = ? AND g.status != 'over' ${parent} ${lock}`).bind(...binds).run();
}

/** A player's note or comment (`parent` = the note it goes under). @rule 805.1, 107.1 */
async function playerPost(ctx: Ctx, parent: number | null) {
  const { env } = ctx;
  const game = ctx.data.game!;
  const player = await getPlayer(env, ctx.request, game);
  if (!player) return json({ error: "Log in to post." }, 401);
  if (!hasNotes(game)) return noNotes();
  const r = readPost(await readJson(ctx.request));
  if ("error" in r) return json({ error: r.error }, 400);
  const nowMs = await clockNow(env);
  let post: { kind: "note" } | { kind: "comment"; note: number; to: string } = { kind: "note" };
  if (parent !== null) {
    const p: any = await env.DB.prepare("SELECT author_kind, player_id FROM notes WHERE id = ? AND game_id = ? AND parent_id IS NULL AND hidden_at IS NULL").bind(parent, game.id).first();
    if (!p) return json({ error: "There is no such note." }, 404);
    post = { kind: "comment", note: parent, to: p.author_kind === "player" ? p.player_id : p.author_kind };
  }
  const { game: g, day } = await loadToday(env, game, nowMs);
  if (g.status === "over") return json({ error: "The game is over." }, 409);
  const asked = checkPostNote(g, lightContext(g, undefined, player as any), { ref: player.id }, post);
  if ("error" in asked) return json({ error: asked.error }, asked.status);
  if (g.status === "playing" && day && isLocked(g, day, nowMs)) return json(refusalBody({ status: 423, error: lockMessage(day.n), processing_day: day.n }), 423);
  const res = await insert(env, g, { parent, kind: "player", playerId: player.id, body: r.body, nowMs, locked: true });
  if (!(res?.meta?.changes > 0)) return whyNot(env, g, parent, nowMs);
  // Gremlin answers a post that names him (rule 805.2), after this returns: it counts as one of the poster's messages to him (106.7) and at the cap there is no answer and nothing said.
  const reserved = await reserveNoteReply(env, g, player, Number(res.meta.last_row_id), r.body, nowMs);
  if (reserved !== null) ctx.waitUntil(finishNoteReply(env, g, player, Number(res.meta.last_row_id), reserved, nowMs));
  return json({ ok: true, ...(await view(env, g, player, nowMs, null)) });
}

/** POST /api/notes {body}. @rule 805.1 */
export const post = (ctx: Ctx) => playerPost(ctx, null);

/** POST /api/notes/<id>/comments {body} (ctx.params.id). @rule 805.1 */
export const comment = async (ctx: Ctx) => {
  const id = asId(ctx.params.id);
  if (id === null) return json({ error: "There is no such note." }, 404);
  return playerPost(ctx, id);
};

/** POST /api/moderator/notes {body, note?}: Chalant's note or comment. The midnight lock does not stop it. @rule 805.1 */
export const chalant = async (ctx: Ctx) => {
  if (!(await authorized(ctx))) return json({ error: "Not authorized." }, 401);
  const { env } = ctx, game = ctx.data.game!;
  if (!hasNotes(game)) return noNotes();
  const body = await readJson(ctx.request);
  const r = readPost(body);
  if ("error" in r) return json({ error: r.error }, 400);
  let parent: number | null = null;
  if (body.note !== undefined && body.note !== null) {
    parent = asId(String(body.note));
    if (parent === null) return json({ error: "There is no such note." }, 404);
  }
  const nowMs = await clockNow(env);
  const res = await insert(env, game, { parent, kind: "chalant", playerId: null, body: r.body, nowMs, locked: false });
  if (!(res?.meta?.changes > 0)) return whyNot(env, game, parent, nowMs);
  return json({ ok: true, id: Number(res.meta.last_row_id) });
};

/** POST /api/moderator/notes/<id>/hide: the moderator hides a note or comment that breaks rule 802.1 (805.3). Hiding a note hides its comments from the page too (they hang under it). @rule 805.3 */
export const hide = async (ctx: Ctx) => {
  if (!(await authorized(ctx))) return json({ error: "Not authorized." }, 401);
  const { env } = ctx, game = ctx.data.game!;
  if (!hasNotes(game)) return noNotes();
  const id = asId(ctx.params.id);
  if (id === null) return json({ error: "There is no such note." }, 404);
  const row: any = await env.DB.prepare("SELECT id, hidden_at FROM notes WHERE id = ? AND game_id = ?").bind(id, game.id).first();
  if (!row) return json({ error: "There is no such note." }, 404);
  if (!row.hidden_at) await env.DB.prepare("UPDATE notes SET hidden_at = ? WHERE id = ? AND game_id = ? AND hidden_at IS NULL").bind(nowIso(await clockNow(env)), id, game.id).run();
  return json({ ok: true, id });
};
