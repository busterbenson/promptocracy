-- Migration 0040: an issue's comments are a Gremlin note's comments (rule 805.1; capability `newsletter`, rule 106.1).
--   newsletters.note_id is the note (notes.id, author_kind 'gremlin', parent_id NULL) that carries a written issue, so a signed-in player's comment on the issue is a comment under that note,
--   through the notes routes and rules that already exist. NULL for an issue with no note: a game with no notes (no rule answers postNote), or an issue written before this change. The Worker's
--   5-minute tick links every written issue that has none (src/lib/newsletter-notes.ts), so the issue of the day being played is linked right after the deploy; nothing is backfilled by hand.
--   Deliberately a plain INTEGER with no REFERENCES, as notes.reply_to is, so the column can be dropped again.
-- Additive only. Deploy order: the code reads and writes this column, so apply it (preview, then production) BEFORE the Worker deploys, after 0039.
-- Down (by hand): ALTER TABLE newsletters DROP COLUMN note_id;   (nothing older reads it; the notes it pointed at stay as ordinary notes)
ALTER TABLE newsletters ADD COLUMN note_id INTEGER;
