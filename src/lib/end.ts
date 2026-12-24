// How the game ends (rule 404): the one place that sets a game's status to 'over'. Nothing else is done here: the existing gates do the stopping
// (dayGate answers 409 "The game is over.", runMidnight skips a game that isn't playing, joins and invites close, finalizeDay opens no next day).
import { NEXT_NIGHT_SEQ } from "../engine/host";
import { Env } from "./util";
import { endingText } from "./ending.js";

// A built-in ending (`ending`, rules 404.2-404.4) or one a game's own rule names (`ending` null, `name`: capability game-end, migration 0044). `rule`: the rule that
// ended it, kept in History's args.
export type Ending =
  | { ending: "paradox" | "last_standing" | "everyone_dead"; name?: null; player: string | null; reason: string; rule?: number }
  | { ending: null; name: string; player: string | null; reason: string; rule?: number };

/**
 * The statements that end game `game` on night `n`, as ONE guarded unit: the status change only lands while the game is playing, and the history line only
 * while this call's ending is the recorded one, so a second run writes nothing twice. `extra` is an additional guard SQL (binds in `extraBinds`) that the caller's
 * batch repeats (the board's once-per-night guard; the night's close). @rule 404
 */
export function endGameStatements(env: Env, game: { id: string }, n: number, end: Ending, name: string | null, now: string, extra = "1", extraBinds: unknown[] = []) {
  const named = end.ending === null ? end.name : null;
  return [
    env.DB.prepare("UPDATE games SET status = 'over', ended_day = ?, ending = ?, ending_name = ?, ending_player_id = ? WHERE id = ? AND status = 'playing' AND " + extra)
      .bind(n, end.ending, named, end.player, game.id, ...extraBinds),
    env.DB.prepare(
      `INSERT INTO events (game_id, kind, text, created_at, day, phase, template, args, player_id, night_seq)
       SELECT ?, 'ended', ?, ?, ?, 'night', 'ended', json_object('ending', ?, 'name', ?, 'reason', ?, 'rule', ?), ?, ${NEXT_NIGHT_SEQ}
       WHERE EXISTS (SELECT 1 FROM games WHERE id = ? AND status = 'over' AND ended_day = ? AND ending IS ? AND ending_name IS ?)
         AND NOT EXISTS (SELECT 1 FROM events WHERE game_id = ? AND kind = 'ended')`,
    ).bind(game.id, endingText(end.ending, name, named), now, n, end.ending, named, end.reason, end.rule ?? null, end.player, game.id, n, game.id, n, end.ending, named, game.id),
  ];
}
