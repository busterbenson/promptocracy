// GET /<slug>/api/history[?before=<day>&days=<n>]: History's list of past ballots, newest day first, for anyone (a visitor too).
// Each day is a ballot that has been COUNTED: its proposals and commissions with their number, proposer, kind and target, the one
// sentence (src/lib/history.js: what it was, how it came out, the count), the totals, and a commission's ticket (number, title, state,
// price). Nothing from a ballot that has not been counted: votes are shown after midnight (rule 104.4), so a proposal still on the
// ballot, today's included, is not here. Read-only; no row ids, no emails, never how anyone voted.
//   {days: [{day, items: [{n, number, kind, target, new_num, title, champion, status, outcome, sentence, result, ticket, by, mine}]}], next}
//   `before` pages: the days older than that one; `next` is the day to pass as `before` for more, or null.
import { getPlayer } from "../lib/auth";
import { HISTORY_STATUSES } from "../lib/history.js";
import { historyDays } from "../lib/history-day";
import { Ctx, json } from "../lib/util";

const DAYS_DEFAULT = 10, DAYS_MAX = 30;

/** @rule 104.4 */
export const get = async (ctx: Ctx) => {
  const { env, request } = ctx;
  const game = ctx.data.game!;
  const player = await getPlayer(env, request, game);
  const q = new URL(request.url).searchParams;
  const asInt = (v: string | null) => (v && /^\d{1,6}$/.test(v) ? Number(v) : null);
  // never the day being played while its ballot is uncounted; once the count has run (the night is locked, processing or deploying) games.day
  // still names that day until the night is finalized, and its counted proposals are History's already: a notification's target must
  // resolve during the night (issue #126). A game that has ended plays no next day, so its last day was counted (finalizeDay).
  const counting: any = await env.DB.prepare("SELECT 1 AS x FROM days WHERE game_id = ? AND n = ? AND status IN ('locked', 'processing', 'deploying')").bind(game.id, game.day ?? 0).first();
  const last = (game.day ?? 0) + (game.status === "over" || counting ? 1 : 0);
  const before = Math.min(asInt(q.get("before")) ?? Infinity, last);
  const n = Math.min(Math.max(asInt(q.get("days")) ?? DAYS_DEFAULT, 1), DAYS_MAX);
  const statuses = HISTORY_STATUSES.map((s: string) => `'${s}'`).join(", ");
  const days = ((await env.DB.prepare(
    `SELECT DISTINCT day_ballot AS day FROM proposals WHERE game_id = ? AND status IN (${statuses}) AND day_ballot < ? ORDER BY day_ballot DESC LIMIT ?`,
  ).bind(game.id, before === Infinity ? 1e9 : before, n + 1).all()).results as any[]).map((r) => r.day as number);
  const shown = days.slice(0, n);
  return json({
    days: await historyDays(env, game, shown, player?.id ?? null),
    next: days.length > n ? shown[shown.length - 1] : null,
  });
};
