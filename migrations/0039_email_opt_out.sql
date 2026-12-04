-- Migration 0039: a player can stop the game's emails (Buster, 2026-12-04: "create a way for players to unsubscribe from the emails").
--   players.emails_off_at  NULL = game emails on (every existing player, and the default); a timestamp = the player turned them off then. A timestamp rather than a 0/1 flag
--                          so there is a record of when. It is per player row, so per game: one person in two games opts out of each on its own. notify() still writes the
--                          in-game notification for a player with emails off; only the email is skipped. Sign-in emails (src/lib/links.ts) ignore it.
-- Additive only, no backfill. Deploy order: the code selects this column, so apply it (preview, then production) BEFORE the Worker deploys.
-- Down (by hand): ALTER TABLE players DROP COLUMN emails_off_at;
ALTER TABLE players ADD COLUMN emails_off_at TEXT;
