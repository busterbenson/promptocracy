// Items creatures hold (rule 704.1; capability `creature-items`, migration 0030). The holdings are `creature_items` (a count per creature and item, never below 0), the record of every
// change is `creature_item_moves`. A give moves one from a player (src/routes/api-give-creature.ts); a rule's afterAction can then make the creature eat one (the eat effect) or lose
// hearts (the hurt effect: at 0 it dies and leaves the board, rules 601.3, 603.2). Each function here is D1 statements for ONE batch (src/engine/host.ts afterActionStatements).
import { Env, nowIso } from "./util";

type Entry = { id: string; name: string | null };

/** @rule 704.1 */
const nameOf = (e: Entry) => e.name ?? e.id;

/**
 * Statements for an eat: the creature's count of `item` goes down by 1 (the CHECK is the backstop), the move is recorded (rule NULL: an afterAction effect is not tagged with its rule), and
 * History says "Blob ate the Flower." @rule 704.1
 */
export function eatStatements(env: Env, game: { id: string; day?: number | null }, creature: { id: number; name: string }, item: Entry, o: { now?: string } = {}) {
  const now = o.now ?? nowIso(), day = game.day || null;
  return [
    env.DB.prepare("UPDATE creature_items SET count = count - 1 WHERE game_id = ? AND creature_id = ? AND entry_id = ?").bind(game.id, creature.id, item.id),
    env.DB.prepare("INSERT INTO creature_item_moves (game_id, kind, creature_id, from_player_id, entry_id, rule, day, created_at) VALUES (?, 'eat', ?, NULL, ?, NULL, ?, ?)").bind(game.id, creature.id, item.id, day, now),
    env.DB.prepare("INSERT INTO events (game_id, kind, text, created_at, day, phase, template, args, player_id) VALUES (?, 'creature_ate', ?, ?, ?, ?, 'creatureAte', json_object('creature', ?, 'entry', ?), NULL)")
      .bind(game.id, `${creature.name} ate the ${nameOf(item)}.`, now, day, day === null ? null : "day", creature.id, item.id),
  ];
}

/**
 * Statements for a hurt that takes a creature from `from` hearts to `left` (never below 0): its hearts are written, and at 0 it leaves the board (`gone_day` = the game's day, rules 601.3,
 * 603.2). `guardFrom` (the hearts the rules saw) makes the hurt guard itself, for an action whose batch does not guard the creature (see below). History says "Blob lost 1 heart and has 2 left." and, at 0, "Blob died." @rule 601.3, 603.2
 */
export function hurtStatements(env: Env, game: { id: string; day?: number | null }, creature: { id: number; name: string }, lost: number, left: number, o: { now?: string; guardFrom?: number } = {}) {
  const now = o.now ?? nowIso(), day = game.day || null, phase = day === null ? null : "day";
  const line = (kind: string, template: string, text: string, args: Record<string, unknown>) => env.DB.prepare(
    "INSERT INTO events (game_id, kind, text, created_at, day, phase, template, args, player_id) VALUES (?, ?, ?, ?, ?, ?, ?, json(?), NULL)",
  ).bind(game.id, kind, text, now, day, phase, template, JSON.stringify(args));
  const hurtText = `${creature.name} lost ${lost} heart${lost === 1 ? "" : "s"} and has ${left} left.`, hurtArgs = { creature: creature.id, hearts: lost, left };
  // A hurt the action's own batch does not guard (a move's, a use's: only a strike's and a give's first statement checks the creature): the History line is the guard, as in a strike. Its text is NULL (NOT NULL
  // fails, the whole batch rolls back, a 409) unless the creature is still on the board with the hearts the rules saw. It goes FIRST: the UPDATE below changes the hearts it checks.
  const guarded = o.guardFrom === undefined ? null : env.DB.prepare(
    `INSERT INTO events (game_id, kind, text, created_at, day, phase, template, args, player_id)
     SELECT g.id, 'creature_hurt', CASE WHEN EXISTS (SELECT 1 FROM creatures c WHERE c.game_id = g.id AND c.id = ? AND c.gone_day IS NULL AND c.hearts IS ?) THEN ? ELSE NULL END, ?, ?, ?, 'creatureHurt', json(?), NULL
     FROM games g WHERE g.id = ?`,
  ).bind(creature.id, o.guardFrom, hurtText, now, day, phase, JSON.stringify(hurtArgs), game.id);
  const update = env.DB.prepare("UPDATE creatures SET hearts = ? WHERE game_id = ? AND id = ? AND gone_day IS NULL").bind(left, game.id, creature.id);
  const out = guarded ? [guarded, update] : [update, line("creature_hurt", "creatureHurt", hurtText, hurtArgs)];
  if (left === 0) {
    out.push(env.DB.prepare("UPDATE creatures SET gone_day = ? WHERE game_id = ? AND id = ? AND gone_day IS NULL").bind(day, game.id, creature.id));
    out.push(line("creature_died", "creatureDied", `${creature.name} died.`, { creature: creature.id }));
  }
  return out;
}
