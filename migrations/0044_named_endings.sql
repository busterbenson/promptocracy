-- An ending a game's own rule names (rule 404; capability game-end, src/engine/capabilities/game-end.js). Rickshaw's 404.5 Title defended, 404.6 Back to back and
-- 404.7 (P123, P134, P140) end the game as the night closes, after the Era is decided, with that ending's name, the day and the winner. games.ending (0019) has a CHECK
-- that lists the three built-in endings (paradox, last_standing, everyone_dead); SQLite cannot change a CHECK in place and `games` is referenced by every other table,
-- so the name goes in a column of its own instead of a rebuild: a named ending is status 'over', ending NULL, ending_name = its name, ended_day and
-- ending_player_id as before. Every row keeps NULL (no game has ended this way). Apply it BEFORE the Worker that writes it is deployed: from that Worker on, every
-- ending (the death endings too) writes the column. Reversible: ALTER TABLE games DROP COLUMN ending_name (once no deployed Worker writes it).
ALTER TABLE games ADD COLUMN ending_name TEXT CHECK (ending_name IS NULL OR length(ending_name) BETWEEN 1 AND 40);
