-- Migration 0030: creatures hold catalog items a player gave them (rule 704.1; capability `creature-items`). Additive: two new tables, no backfill (no creature holds anything yet).
--   creature_items       what each creature holds now: one row per (creature, item) with a count; the CHECK means no count can ever go negative.
--   creature_item_moves  the record of every change: a give (from_player_id set) or an eat (a rule's eat effect; from_player_id NULL).
-- Down (by hand): DROP TABLE creature_item_moves; DROP TABLE creature_items;
CREATE TABLE creature_items (
  game_id TEXT NOT NULL REFERENCES games(id),
  creature_id INTEGER NOT NULL REFERENCES creatures(id),   -- creatures.id is one key across every game
  entry_id TEXT NOT NULL,                                  -- the catalog item (I1)
  count INTEGER NOT NULL DEFAULT 0 CHECK (count >= 0),
  PRIMARY KEY (game_id, creature_id, entry_id)
);
CREATE TABLE creature_item_moves (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  game_id TEXT NOT NULL REFERENCES games(id),
  kind TEXT NOT NULL CHECK (kind IN ('give', 'eat')),
  creature_id INTEGER NOT NULL REFERENCES creatures(id),
  from_player_id TEXT,              -- the giver (a give); NULL for an eat
  entry_id TEXT NOT NULL,
  rule INTEGER,                     -- the rule that allowed the give; NULL for an eat (an afterAction effect is not tagged with its rule)
  day INTEGER,
  created_at TEXT NOT NULL
);
CREATE INDEX creature_item_moves_giver_day ON creature_item_moves (game_id, from_player_id, day);
