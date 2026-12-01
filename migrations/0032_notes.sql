-- Migration 0032: notes and comments (rule 805; capability `notes`; commission W12). Additive: one new table and two indexes, no backfill (no game has notes yet).
--   A note is a row with parent_id NULL; a comment is a row whose parent_id is a note of the SAME game. One level only: the trigger refuses a comment on a comment
--   and a comment on another game's note (a CHECK cannot see another row). author_kind 'player' carries player_id, 'gremlin' and 'chalant' carry none.
--   hidden_at is the moderator's hide (rule 805.2): NULL = shown. Posts are never edited or deleted.
-- Deploy order: the code needs the table, so this is applied (preview, then production) BEFORE the Worker deploys, after 0031.
-- Down (by hand): DROP TRIGGER notes_one_level; DROP TABLE notes; (nothing older reads it)
CREATE TABLE notes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  game_id TEXT NOT NULL REFERENCES games(id),
  parent_id INTEGER REFERENCES notes(id),
  author_kind TEXT NOT NULL CHECK (author_kind IN ('player', 'gremlin', 'chalant')),
  player_id TEXT,
  body TEXT NOT NULL CHECK (length(body) BETWEEN 1 AND 2000),
  day INTEGER,                          -- games.day when posted (the "Day N" label); NULL before day 1
  at TEXT NOT NULL,
  hidden_at TEXT,
  CHECK ((author_kind = 'player') = (player_id IS NOT NULL)),
  FOREIGN KEY (game_id, player_id) REFERENCES players(game_id, id)
);
CREATE INDEX notes_list ON notes(game_id, parent_id, id);
CREATE INDEX notes_comments ON notes(parent_id, id) WHERE parent_id IS NOT NULL;
CREATE TRIGGER notes_one_level BEFORE INSERT ON notes
WHEN NEW.parent_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM notes p WHERE p.id = NEW.parent_id AND p.game_id = NEW.game_id AND p.parent_id IS NULL)
BEGIN
  SELECT RAISE(ABORT, 'a comment goes under a note of the same game');
END;
