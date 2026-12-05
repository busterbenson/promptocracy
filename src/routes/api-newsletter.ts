// GET /<slug>/api/newsletter: today's newsletter for anyone (a visitor too), like /api/history (rule 106.1; capability `newsletter`).
//   {issue: {day, title, text, written_at, note, comments} | null, pending: boolean}
// `note` is the id of the Gremlin note that carries the issue (rule 805.1: its comments are the issue's, read from GET /api/notes/<id> and posted to /api/notes/<id>/comments), null in a game with no notes or
// before the issue has its note; `comments` is how many comments it has.
// `pending` is true while today's issue is owed and still being tried (the page asks again, a few times, until it is written); false once it is written, failed, skipped or never owed.
// `title` is the masthead (the catalog entry's name). Only an issue that is WRITTEN and is for the day being played is shown: a day whose issue was never written (no budget, three failed tries, a rule that did
// not ask) shows nothing, never yesterday's. No `?day=`: past issues are kept and read back to Gremlin, not browsed. Read-only; no row ids, no errors, no attempt counts.
import { issuesFor } from "../lib/newsletter-notes";
import { Ctx, json } from "../lib/util";

/** @rule 106.1, 805.1 */
export const get = async (ctx: Ctx) => {
  const { env } = ctx;
  const game = ctx.data.game!;
  // ONE read of today's row, so the issue and `pending` cannot disagree when the write lands between two reads: a written row is the issue, an owed one is pending, anything else (failed, skipped) is neither.
  const row: any = await env.DB.prepare(
    "SELECT n.day, n.entry, n.text, n.written_at, n.status FROM newsletters n JOIN games g ON g.id = n.game_id AND g.day = n.day WHERE n.game_id = ? AND n.status IN ('written', 'owed')",
  ).bind(game.id).first();
  const written = row && row.status === "written";
  const issue = written ? (await issuesFor(env, game, [row.day])).get(row.day) ?? null : null;
  return json({ issue, pending: !!row && row.status === "owed" });
};
