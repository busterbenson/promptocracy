-- Migration 0029: the tiles players' pieces left today (rule 504.2; capability `departures`). Additive: one new table, no backfill.
--   tile_departures  one row per move: the tile the piece stood on before it moved, the day (games.day) and who moved. A rule reads
--                    the current day's rows as ctx.leftToday; rows of earlier days are kept and never read by rules.
-- Down (by hand): DROP TABLE tile_departures;
CREATE TABLE tile_departures (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  game_id TEXT NOT NULL REFERENCES games(id),
  day INTEGER NOT NULL,
  player_id TEXT NOT NULL,
  x INTEGER NOT NULL, y INTEGER NOT NULL, z INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  FOREIGN KEY (game_id, player_id) REFERENCES players(game_id, id)
);
CREATE INDEX tile_departures_day ON tile_departures (game_id, day, x, y, z);
