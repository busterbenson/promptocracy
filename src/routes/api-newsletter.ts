// GET /<slug>/api/newsletter: today's newsletter for anyone (a visitor too), like /api/history (rule 106.1; capability `newsletter`).
//   {issue: {day, title, text, written_at} | null, pending: boolean}
// `pending` is true while today's issue is owed and still being tried (the page asks again, a few times, until it is written); false once it is written, failed, skipped or never owed.
// `title` is the masthead (the catalog entry's name). Only an issue that is WRITTEN and is for the day being played is shown: a day whose issue was never written (no budget, three failed tries, a rule that did
// not ask) shows nothing, never yesterday's. No `?day=`: past issues are kept and read back to Gremlin, not browsed. Read-only; no row ids, no errors, no attempt counts.
import { Ctx, json } from "../lib/util";

/** @rule 106.1 */
export const get = async (ctx: Ctx) => {
  const { env } = ctx;
  const game = ctx.data.game!;
  const row: any = await env.DB.prepare(
    "SELECT n.day, n.entry, n.text, n.written_at FROM newsletters n JOIN games g ON g.id = n.game_id AND g.day = n.day WHERE n.game_id = ? AND n.status = 'written'",
  ).bind(game.id).first();
  const owed: any = row ? null : await env.DB.prepare("SELECT 1 AS x FROM newsletters n JOIN games g ON g.id = n.game_id AND g.day = n.day WHERE n.game_id = ? AND n.status = 'owed'").bind(game.id).first();
  return json({ issue: row ? { day: row.day, title: row.entry, text: row.text, written_at: row.written_at } : null, pending: !!owed });
};
