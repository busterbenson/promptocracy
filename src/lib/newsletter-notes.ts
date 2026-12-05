// The newsletter's issues as the pages read them, and their notes (rule 106.1 with rule 805.1; capability `newsletter`, migration 0040). A written issue is also a Gremlin note (`notes`, author_kind 'gremlin',
// body = the issue), linked by `newsletters.note_id`; a signed-in player's comment on the issue is a comment under that note, posted through the notes routes and checked by the game's own postNote rule.
// A game that has no notes (no rule answers postNote) gets no note, and its issues are read-only.
import { hasNotes } from "../engine/host";
import { Env } from "./util";

/** How many unlinked issues one tick links: a game has one new issue a day, so this is only the backlog after a deploy. @rule 805.1 */
const LINK_AT_MOST = 10;

/**
 * The issues of the given days that are WRITTEN, as a visitor reads them: `{day, title, text, written_at, note, comments}`; `note` is the id of the note that carries it (null when the game has no notes, the
 * issue has none yet, or the moderator hid it) and `comments` how many shown comments it has (0 with no note). Keyed by the issue's day. @rule 106.1, 805.1
 */
export async function issuesFor(env: Env, game: any, days: number[]): Promise<Map<number, any>> {
  const out = new Map<number, any>();
  if (!days.length) return out;
  const rows = (await env.DB.prepare(
    `SELECT day, entry, text, written_at, note_id FROM newsletters WHERE game_id = ? AND status = 'written' AND day IN (${days.map(() => "?").join(",")})`,
  ).bind(game.id, ...days).all()).results as any[];
  const ids = hasNotes(game) ? rows.map((r) => r.note_id).filter((n) => Number.isInteger(n) && n > 0) : [];
  const shown = new Map<number, number>();
  if (ids.length) {
    for (const r of ((await env.DB.prepare(
      `SELECT n.id, (SELECT COUNT(*) FROM notes c WHERE c.parent_id = n.id AND c.hidden_at IS NULL) AS comments FROM notes n
       WHERE n.game_id = ? AND n.parent_id IS NULL AND n.hidden_at IS NULL AND n.author_kind = 'gremlin' AND n.id IN (${ids.map(() => "?").join(",")})`,
    ).bind(game.id, ...ids).all()).results as any[])) shown.set(r.id, r.comments);
  }
  for (const r of rows) out.set(r.day, { day: r.day, title: r.entry, text: r.text, written_at: r.written_at, note: shown.has(r.note_id) ? r.note_id : null, comments: shown.get(r.note_id) ?? 0 });
  return out;
}

/**
 * Gives every written issue that has no note its note, in a game that has notes. The note is the issue's own words, dated the issue's day and written time, one INSERT and the link in ONE batch (the link
 * is `last_insert_rowid()`, and both statements carry the same guard: written, no note yet), so two ticks at once make one note and an issue never has two. Returns how many it linked. Never throws on
 * one issue: the next tick tries it again. @rule 106.1, 805.1
 */
export async function linkIssueNotes(env: Env, game: any): Promise<number> {
  if (!hasNotes(game)) return 0;
  const rows = (await env.DB.prepare("SELECT day FROM newsletters WHERE game_id = ? AND status = 'written' AND note_id IS NULL AND text IS NOT NULL ORDER BY day LIMIT ?").bind(game.id, LINK_AT_MOST).all()).results as any[];
  let linked = 0;
  for (const r of rows) {
    try {
      const res = await env.DB.batch([
        env.DB.prepare(
          `INSERT INTO notes (game_id, parent_id, author_kind, player_id, body, day, at)
           SELECT n.game_id, NULL, 'gremlin', NULL, n.text, n.day, COALESCE(n.written_at, n.created_at) FROM newsletters n
           WHERE n.game_id = ? AND n.day = ? AND n.status = 'written' AND n.note_id IS NULL AND n.text IS NOT NULL`,
        ).bind(game.id, r.day),
        env.DB.prepare(
          `UPDATE newsletters SET note_id = last_insert_rowid()
           WHERE game_id = ? AND day = ? AND status = 'written' AND note_id IS NULL AND EXISTS (SELECT 1 FROM notes WHERE id = last_insert_rowid() AND game_id = ? AND author_kind = 'gremlin' AND parent_id IS NULL)`,
        ).bind(game.id, r.day, game.id),
      ]);
      if (res[1]?.meta?.changes) linked++;
    } catch (e: any) {
      console.error(`newsletter note ${game.slug} day ${r.day}:`, e?.message || "error");
    }
  }
  return linked;
}
