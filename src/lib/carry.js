// Carried proposals (Buster, 2026-11-29: "passed proposals must never be returned; the night implements them with its best interpretation").
// A proposal that passed and was sent back (not_applied) is put back to `passed`, and the next night applies it with that night's own ballot.
// Its ballot day is unchanged (History still says which ballot it passed on), so "tonight's work" is no longer "day_ballot = n": it is every proposal that passed
// on night n's ballot or an earlier one and has not been applied. Every query that feeds or settles a night asks through this file, so one rule says
// what "waiting for the night" means.
// Pure: no D1 here. The routes (api-moderator.ts) and the night (day.ts, engine/host.ts) build their SQL from these fragments.

/**
 * What waits for night n: passed on that ballot or an earlier one, and not yet enacted or sent back. Binds one value, n. `alias` is the table's
 * alias with its dot ("q."), or "".
 * @rule 107.2
 */
export const nightPending = (alias = "") => `${alias}status = 'passed' AND ${alias}day_ballot <= ?`;

/**
 * What night n settled: a proposal of its own ballot, or a carried one decided at or after the night began (the day's end), whatever
 * status it has now. Binds three values, n three times. Carried items keep their ballot day, so "decided during night n" is the only
 * thing that says a carried item was part of it. It assumes a carried item's decided_at (when it was sent back) is before the day's end, which holds
 * because carrying is allowed only while the day is open, and that the night's writes are stamped after it (the clock only moves forward). A day with
 * no `days` row matches only its own ballot. @rule 107.2
 */
export const nightDecided = (alias = "") =>
  `(${alias}day_ballot = ? OR (${alias}day_ballot < ? AND ${alias}decided_at >= (SELECT ends_at FROM days WHERE days.game_id = ${alias}game_id AND days.n = ?)))`;

/**
 * The night each rule got its number (rule 108.1): the night that enacted the proposal that added or moved it, which is the day whose end came last before
 * its decided_at. A carried proposal is enacted a night after its ballot, so its ballot day is not its age; with no days row to place it, the ballot day stands.
 * Binds the game id. @rule 108.1
 */
export const RULE_AGES_SQL = `SELECT p.new_num, COALESCE((SELECT MAX(d.n) FROM days d WHERE d.game_id = p.game_id AND d.ends_at <= p.decided_at), p.day_ballot) AS age
  FROM proposals p WHERE p.game_id = ? AND p.status = 'enacted' AND p.kind IN ('add', 'move') AND p.new_num IS NOT NULL ORDER BY age, p.number`;

/** The numbers enacted by night n, carried ones included: the night's board is told these (rule 602.3). Binds game id, then nightDecidedBinds(n). @rule 107.2 */
export const ENACTED_TONIGHT_SQL = `SELECT number FROM proposals q WHERE q.game_id = ? AND ${nightDecided("q.")} AND q.status = 'enacted' ORDER BY q.number`;

/** The binds for nightDecided. @rule 107.2 */
export const nightDecidedBinds = (n) => [n, n, n];

/**
 * The History line for one carried proposal, in plain words: what it was, that it carries to tonight and is applied first, and, when its
 * rule number changed, that the words are as voted and only the number differs. `renumber` is {from, to, why} or null.
 * @rule 107.2
 */
export function carriedLine({ number, ballotDay, renumber }) {
  const first = `P${number} passed on day ${ballotDay} but could not be applied. It carries to tonight and is applied first, with no new vote.`;
  if (!renumber) return first;
  return `${first} It was voted as new rule ${renumber.from}, ${renumber.why}; it takes rule ${renumber.to} instead, and its words are exactly as voted.`;
}

/** The note the moderator posts to History for a change made outside a vote (an operator's rule commit): one plain sentence. */
export const NOTICE_MAX = 600;
/** What is wrong with a notice's body, or null. @rule 107.2 */
export const noticeProblem = (body) =>
  typeof body !== "string" || !body.trim() ? "Send {body}: one plain sentence for History." : body.length > NOTICE_MAX ? `The notice is at most ${NOTICE_MAX} characters.` : null;
