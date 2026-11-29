// Items players hold (rule 704.1: an item comes by the rule that gives it to you). The holdings are `player_items` (a count per player and item, never
// below 0), the record of every change is `item_moves`. A give moves one (src/routes/api-give-item.ts); a grant adds some from nowhere: a rule's grant effect
// (src/engine/host.ts afterActionStatements) or the operator's one-time grant (the moderator route, scripts/grant-items.mjs). Each is D1 statements for ONE batch.
import { Env, nowIso } from "./util";

type Item = { id: string; name: string | null };

/** The article-and-name a line says: "a Flower". @rule 704.1 */
export const aItem = (item: Item) => `a ${item.name ?? item.id}`;

/**
 * Where a grant is written when a rule gives it at night (rule 602): the night `n`, and the guard and ordering the night's other statements carry (src/engine/host.ts):
 * `open` is the SQL that holds only while the night's board is still open, `ob` its binds, `seq` the SQL for the next place in the night's History order (its binds are game id, n).
 */
export type NightWrite = { n: number; open: string; ob: unknown[]; seq: string };

/**
 * Statements that add `count` of `item` to a player's holdings, record the grant in item_moves and write one History line, "<name> got a Flower (I1)."
 * ("got 3 of Flower (I1)." for a count over 1). With `grantId` the item_moves insert is unique per (game, grant, player),
 * so a second run of the same grant violates the unique index and the whole batch is refused: that is how a grant happens once.
 * With `skipIfGiven` (a rule's once-grant) a second run instead writes nothing: each statement is guarded by "no item_moves row for this grant and player yet", and the
 * three are ordered so the guard of each sees the state before this grant (the item_moves row last). The unique index stays the backstop for a race.
 * With `night` the History line is a night line (phase night, in the night's sequence) and every statement is held by the night's guard, so a retried night grants once.
 * @rule 704.1
 */
export function grantStatements(env: Env, game: { id: string; day?: number | null }, playerId: string, item: Item, count: number,
  o: { now?: string; grantId?: string | null; rule?: number | null; skipIfGiven?: boolean; night?: NightWrite } = {}) {
  const now = o.now ?? nowIso();
  const label = `${item.name ?? item.id} (${item.id})`;
  const line = count === 1 ? ` got a ${label}.` : ` got ${count} of ${label}.`;
  const night = o.night;
  const day = night ? night.n : game.day || null;
  const skip = !!(o.skipIfGiven && o.grantId);
  if (!skip && !night) {
    // The operator's grant and a rule's grant after an action: as they have always been.
    return [
      env.DB.prepare("INSERT INTO item_moves (game_id, kind, player_id, from_player_id, entry_id, rule, day, grant_id, created_at) VALUES (?, 'grant', ?, NULL, ?, ?, ?, ?, ?)")
        .bind(game.id, playerId, item.id, o.rule ?? null, day, o.grantId ?? null, now),
      env.DB.prepare("INSERT INTO player_items (game_id, player_id, entry_id, count) VALUES (?, ?, ?, ?) ON CONFLICT (game_id, player_id, entry_id) DO UPDATE SET count = count + excluded.count")
        .bind(game.id, playerId, item.id, count),
      env.DB.prepare(
        `INSERT INTO events (game_id, kind, text, created_at, day, phase, template, args, player_id)
         SELECT p.game_id, 'item_granted', p.display_name || ?, ?, ?, ${day === null ? "NULL" : "'day'"}, 'itemGranted', json_object('to', p.id, 'entry', ?, 'count', ?), p.id
         FROM players p WHERE p.game_id = ? AND p.id = ?`,
      ).bind(line, now, day, item.id, count, game.id, playerId),
    ];
  }
  // A rule's once-grant and the night's grants: every statement is held by a guard (not given yet, night board still open).
  /** @rule 704.1 */
  const guard = (binds: unknown[]) => ({
    sql: [skip ? "NOT EXISTS (SELECT 1 FROM item_moves WHERE game_id = ? AND grant_id = ? AND player_id = ?)" : "1 = 1", night ? night.open : "1 = 1"].join(" AND "),
    binds: [...(skip ? [game.id, o.grantId, playerId] : []), ...(night ? night.ob : []), ...binds],
  });
  const g = guard([]);
  const moveStmt = env.DB.prepare(
    `INSERT INTO item_moves (game_id, kind, player_id, from_player_id, entry_id, rule, day, grant_id, created_at) SELECT ?, 'grant', ?, NULL, ?, ?, ?, ?, ? WHERE ${g.sql}`,
  ).bind(game.id, playerId, item.id, o.rule ?? null, day, o.grantId ?? null, now, ...g.binds);
  const heldStmt = env.DB.prepare(
    `INSERT INTO player_items (game_id, player_id, entry_id, count) SELECT ?, ?, ?, ? WHERE ${g.sql} ON CONFLICT (game_id, player_id, entry_id) DO UPDATE SET count = count + excluded.count`,
  ).bind(game.id, playerId, item.id, count, ...g.binds);
  const evStmt = env.DB.prepare(
    `INSERT INTO events (game_id, kind, text, created_at, day, phase, template, args, player_id${night ? ", night_seq" : ""})
     SELECT p.game_id, 'item_granted', p.display_name || ?, ?, ?, ${night ? "'night'" : day === null ? "NULL" : "'day'"}, 'itemGranted', json_object('to', p.id, 'entry', ?, 'count', ?), p.id${night ? `, ${night.seq}` : ""}
     FROM players p WHERE p.game_id = ? AND p.id = ? AND ${g.sql}`,
  ).bind(line, now, day, item.id, count, ...(night ? [game.id, night.n] : []), game.id, playerId, ...g.binds);
  // The record last when a once-grant skips (its guard reads item_moves); otherwise the order a grant has always had.
  return skip ? [evStmt, heldStmt, moveStmt] : [moveStmt, heldStmt, evStmt];
}
