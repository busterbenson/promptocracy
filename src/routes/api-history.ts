// GET /<slug>/api/history[?before=<day>&days=<n>]: History's list of past days, newest day first, for anyone (a visitor too).
// EVERY day that has ended is a day here (day 1 up to the last one counted), a day with an empty ballot too: the list is the run of days, never the days that happen to have a proposal (a day with nothing on
// its ballot, or the day whose night just ran, used to be missing). Each day has its ballot, which has been COUNTED: its proposals and commissions with their number, proposer, kind and target, the one
// sentence (src/lib/history.js: what it was, how it came out, the count), the totals, and a commission's ticket (number, title, state,
// price). Nothing from a ballot that has not been counted: votes are shown after midnight (rule 104.4), so a proposal still on the
// ballot, today's included, is not here. Read-only; no row ids, no emails, never how anyone voted.
//   {days: [{day, items: [{n, number, kind, target, new_num, title, champion, status, outcome, sentence, result, ticket, by, mine}], night: [line], issue}], next}
//   `night` is that day's night in the public History's own words (the lines /api/game serves), oldest first; `issue` is the newsletter issue that tells that night, the one the NEXT day opened with (rule 106.1: Gremlin
//   writes it from this ballot and these lines), {day, title, text, written_at, note, comments} as /api/newsletter gives it, or null when there is none (never written, failed, skipped, or a game with no newsletter).
//   `before` pages: the days older than that one; `next` is the day to pass as `before` for more, or null.
import { getPlayer } from "../lib/auth";
import { historyDays, nightLines } from "../lib/history-day";
import { issuesFor } from "../lib/newsletter-notes";
import { Ctx, json } from "../lib/util";

const DAYS_DEFAULT = 10, DAYS_MAX = 30;

/** @rule 104.4, 106.1 */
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
  // the run of ended days below `before`, newest first: a day is History's whether or not anything was on its ballot
  const shown: number[] = [];
  for (let d = Math.min(before, last) - 1; d >= 1 && shown.length < n; d--) shown.push(d);
  const lowest = shown.length ? shown[shown.length - 1] : 1;
  const [items, night, issues] = await Promise.all([historyDays(env, game, shown, player?.id ?? null), nightLines(env, game, shown), issuesFor(env, game, shown.map((d) => d + 1))]);
  return json({
    days: items.map((x) => ({ ...x, night: night.get(x.day) ?? [], issue: issues.get(x.day + 1) ?? null })),
    next: lowest > 1 ? lowest : null,
  });
};
