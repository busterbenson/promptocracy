-- Migration 0041: each player's order of the items in the Inventory Bar (rule 702.1; capability `site-panels`; Rickshaw's The Inventory Bar, 209.1: "a sideways scrolling row they can reorder by dragging").
--   player_item_order  one row per player: `item_order` is a JSON array of catalog item entry ids, the order the player dragged the bar into (at most 100, each once). Items the player holds that
--                      are not in it come after, in the catalog's order; ids of items they no longer hold stay in it (they take their place again if the item comes back). It is a personal arrangement of
--                      what the site shows: it changes nothing in play, so it is not a game action, not History and not stopped by the midnight lock.
-- Additive only, no backfill: a player with no row sees the catalog's order. Deploy order: the code reads and writes this table, so apply it (preview, then production) BEFORE the Worker deploys.
-- Down (by hand): DROP TABLE player_item_order;
CREATE TABLE player_item_order (
  game_id TEXT NOT NULL REFERENCES games(id),
  player_id TEXT NOT NULL,
  item_order TEXT NOT NULL CHECK (json_valid(item_order) AND json_type(item_order) = 'array' AND json_array_length(item_order) <= 100),
  updated_at TEXT NOT NULL,
  PRIMARY KEY (game_id, player_id),
  FOREIGN KEY (game_id, player_id) REFERENCES players(game_id, id)
);
