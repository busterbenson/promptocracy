-- Migration 0035: an item can be named by a holder, a holder can write a spell, and a rule can pass an item from one player to another (rule 704.1; capabilities `item-names`, `item-spells`,
-- `item-pass`). (0034 is the open catalog-art PR's; this is the next free number.)
--   item_moves   rebuilt so `kind` may also be 'move' (a rule's moveItem effect: an item passed without a give action). SQLite cannot widen a CHECK in place, so the table is rebuilt
--                with every column, index and row carried over as it is (same ids). Nothing in the code reads a 'move' row as a give: gives and the day's gives read kind = 'give' only.
--   item_names   the name a holder gave an item KIND, once: one row per (game, item entry). The item's own name stays on the catalog entry.
--   item_spells  a spell a holder wrote: a name (<= 40), its text (<= 280, History only, never read by a rule) and one effect picked from a fixed menu. Pending until the night casts it
--                (cast_night set; target_id the player it landed on, or NULL when it landed on no one). One pending spell per (game, item, caster) at a time.
-- First finder (who first got an item) needs no column: it is the first 'grant' row of the item in item_moves.
-- Deploy order: the code reads these tables, so apply this (preview, then production) BEFORE the Worker deploys.
-- Down (by hand): DROP TABLE item_spells; DROP TABLE item_names; rebuild item_moves with the CHECK (kind IN ('give', 'grant')) after deleting its 'move' rows.
CREATE TABLE item_moves_new (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  game_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('give', 'grant', 'move')),
  player_id TEXT NOT NULL,
  from_player_id TEXT,
  entry_id TEXT NOT NULL,
  rule INTEGER,
  day INTEGER,
  grant_id TEXT,
  created_at TEXT NOT NULL,
  FOREIGN KEY (game_id, player_id) REFERENCES players(game_id, id)
);
INSERT INTO item_moves_new (id, game_id, kind, player_id, from_player_id, entry_id, rule, day, grant_id, created_at)
  SELECT id, game_id, kind, player_id, from_player_id, entry_id, rule, day, grant_id, created_at FROM item_moves;
DROP TABLE item_moves;
ALTER TABLE item_moves_new RENAME TO item_moves;
CREATE INDEX item_moves_giver_day ON item_moves(game_id, from_player_id, day);
CREATE UNIQUE INDEX item_moves_grant_once ON item_moves(game_id, grant_id, player_id) WHERE grant_id IS NOT NULL;

CREATE TABLE item_names (
  game_id TEXT NOT NULL,
  entry_id TEXT NOT NULL,           -- the item kind (I9)
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 40),
  named_by TEXT NOT NULL,           -- the holder who named it
  day INTEGER,
  created_at TEXT NOT NULL,
  PRIMARY KEY (game_id, entry_id),
  FOREIGN KEY (game_id, named_by) REFERENCES players(game_id, id)
);

CREATE TABLE item_spells (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  game_id TEXT NOT NULL,
  entry_id TEXT NOT NULL,           -- the spell-capable item the caster held when they wrote it
  caster_id TEXT NOT NULL,
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 40),
  text TEXT NOT NULL CHECK (length(text) BETWEEN 1 AND 280),
  effect TEXT NOT NULL,             -- one of the fixed menu (src/engine/capabilities/item-spells.js SPELL_EFFECTS)
  written_day INTEGER,
  target_id TEXT,                   -- who it landed on; NULL while pending, and for a spell that landed on no one
  cast_night INTEGER,               -- NULL while pending; the night that cast it
  created_at TEXT NOT NULL,
  FOREIGN KEY (game_id, caster_id) REFERENCES players(game_id, id)
);
CREATE UNIQUE INDEX item_spells_one_pending ON item_spells(game_id, entry_id, caster_id) WHERE cast_night IS NULL;
CREATE INDEX item_spells_cast ON item_spells(game_id, cast_night);
