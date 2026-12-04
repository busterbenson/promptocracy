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
  // ONE read of today's row, so the issue and `pending` cannot disagree when the write lands between two reads: a written row is the issue, an owed one is pending, anything else (failed, skipped) is neither.
  const row: any = await env.DB.prepare(
    "SELECT n.day, n.entry, n.text, n.written_at, n.status FROM newsletters n JOIN games g ON g.id = n.game_id AND g.day = n.day WHERE n.game_id = ? AND n.status IN ('written', 'owed')",
  ).bind(game.id).first();
  const written = row && row.status === "written";
  return json({ issue: written ? { day: row.day, title: row.entry, text: row.text, written_at: row.written_at } : null, pending: !!row && row.status === "owed" });
};
