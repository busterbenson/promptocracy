-- Migration 0033: which post a Gremlin comment answers (rule 805.2; W12 follow-up). Additive: one nullable column on notes, no backfill (nothing answers a post yet).
--   reply_to is the id of the note or comment Gremlin answered; a comment under a note answers either the note itself or one of that note's comments, so it is the note's own id or a comment's id.
--   NULL for every post a player or Chalant wrote. Deliberately a plain INTEGER with no REFERENCES, so the column can be dropped again.
-- Deploy order: the code writes the column, so this is applied (preview, then production) BEFORE the Worker deploys, after 0032.
-- Down (by hand): ALTER TABLE notes DROP COLUMN reply_to;   (nothing older reads it)
ALTER TABLE notes ADD COLUMN reply_to INTEGER;
