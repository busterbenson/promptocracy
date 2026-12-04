// The counted ballot of the given days, exactly as History shows it to anyone (rule 104.4): what src/routes/api-history.ts serves and what the newsletter (src/lib/newsletter.ts) reads, so the newsletter
// can only see what a visitor sees. Each item is {n, number, kind, target, new_num, title, champion, status, outcome, sentence, result, ticket, by, mine}; `mine` is true only for the viewer's own
// proposal (a visitor and the newsletter pass no viewer, so it is false). Nothing from an uncounted ballot (the caller passes only days that were counted); no row ids, no emails, never how anyone voted.
import { HISTORY_STATUSES, outcomeSentence, proposalSentence } from "./history.js";
import { landedFromArgs } from "./landed.js";
import { commissionsFor } from "./ticket-view";
import { Env, colorOf } from "./util";

/** The days' items: `days` newest first and contiguous in the way History pages them (the rows read are those between the newest and the oldest). @rule 104.4 */
export async function historyDays(env: Env, game: any, days: number[], viewerId: string | null = null): Promise<{ day: number; items: any[] }[]> {
  if (!days.length) return [];
  const statuses = HISTORY_STATUSES.map((s: string) => `'${s}'`).join(", ");
  const rows = (await env.DB.prepare(
    `SELECT q.*, p.display_name AS name, p.color FROM proposals q JOIN players p ON p.game_id = q.game_id AND p.id = q.player_id
     WHERE q.game_id = ? AND q.status IN (${statuses}) AND q.day_ballot <= ? AND q.day_ballot >= ? ORDER BY q.day_ballot DESC, q.number`,
  ).bind(game.id, days[0], days[days.length - 1]).all()).results as any[];
  const tickets = await commissionsFor(env, game.id, rows.filter((r) => r.kind === "commission").map((r) => r.id));
  const { bookFor } = await import("../routes/api-proposals");   // not at load: that route reaches back into day.ts, which reaches the newsletter, which reads this
  const book = (await bookFor(game)).book;
  // How a proposal the night did not apply turned out once an operator landed it (the moderator's `landed` route): its `proposal_landed` line says where and how.
  const landed = new Map<number, any>();
  if (rows.some((r) => r.status === "enacted")) {
    for (const e of ((await env.DB.prepare("SELECT args FROM events WHERE game_id = ? AND kind = 'proposal_landed' ORDER BY id").bind(game.id).all()).results as any[])) {
      const l = landedFromArgs(e.args);
      if (l) landed.set(l.proposal, l);
    }
  }
  const item = (row: any) => {
    const r = row.status === "enacted" && landed.has(row.number) ? { ...row, landed: landed.get(row.number) } : row;
    const ticket = tickets.get(r.id);
    const block = r.kind === "mark" && book.byNum[r.target]?.kind === "block";
    return {
      n: `P${r.number}`, number: r.number, kind: r.kind, target: r.target, new_num: r.new_num ?? null, title: r.title ?? null, champion: !!r.champion,
      status: r.status, outcome: outcomeSentence(r), sentence: proposalSentence(r, ticket, { block }),
      result: { yes: r.yes, no: r.no, didnt_vote: r.absent, passed: r.status !== "failed", applied: r.status === "enacted" ? true : r.status === "not_applied" ? false : null },
      ticket: ticket ? { n: ticket.n, title: ticket.title, state: ticket.state, price: ticket.price } : null,
      by: { name: r.name, color: colorOf(r.color) },
      mine: !!viewerId && r.player_id === viewerId,
    };
  };
  return days.map((d) => ({ day: d, items: rows.filter((r) => r.day_ballot === d).map(item) }));
}
