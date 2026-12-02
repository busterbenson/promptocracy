-- A drawing for a catalog entry that has none, however it was made (rules 701.1, 701.6; src/lib/catalog-art.ts).
-- Numbered 0034: after notes.reply_to (0033).
--
-- An entry a proposal adds to catalog.json has no ticket, so none of the ticket tables (art_refs, art_draws: ticket_id NOT NULL) can hold its drawing.
-- The moderator's catalog-art pass asks the Worker to draw one entry at a time; this table is that call's record and its memory: one row per game and
-- entry id, so asking again for an entry that is drawn costs nothing (the answer is the stored key), and a call that died is told apart from one in flight.
--   state  pending (a call is out; stale after DRAWING_STALE_MS) | done (a picture exists at art/<hash>; reason says if it failed its look) | failed (nothing was drawn)
--   prompt, look  what the site wrote for the entry (the art prompt the picture was made from, and the flavor line); the moderator writes them into catalog.json
--   reason  the draw's note, in the same words as art_draws.reason ('check failed: ...', 'unchecked: ...', or empty for a pass); on a failed row, why
-- The picture is stored under art/<hash> directly (it is saved, not a draft: no tmp/ stop, no 30-day expiry) and has an art_objects row and an art_cuts row like any drawing.
-- Reversible: one new table, no existing table touched (down = drop catalog_art; the pictures stay in the bucket and are named by catalog.json).
CREATE TABLE catalog_art (
  game_id TEXT NOT NULL REFERENCES games(id),
  entry_id TEXT NOT NULL CHECK (entry_id GLOB '[ICTSF][1-9]*'),
  name TEXT NOT NULL,
  kind TEXT NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('pending', 'done', 'failed')),
  prompt TEXT,
  look TEXT,
  hash TEXT CHECK (hash IS NULL OR (length(hash) = 64 AND hash NOT GLOB '*[^0-9a-f]*')),
  reason TEXT,
  model TEXT,
  started_at TEXT NOT NULL,
  ended_at TEXT,
  PRIMARY KEY (game_id, entry_id)
);
