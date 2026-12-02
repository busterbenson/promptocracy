-- The size class `big` (Buster, 2026-12-02: "create a size class for objects at 2x2 tile size too"): between medium and large (public/js/size-class.js).
-- Numbered 0037: after catalog_art.scale (0036).
--
-- Migration 0036 added catalog_art.scale with a CHECK that lists the five classes it knew; SQLite cannot change a CHECK in place, so this rebuilds the table with the
-- six-class CHECK (tiny | small | medium | big | large | huge). catalog_art has no index and nothing references it (no foreign key points at it), so the rebuild is
-- the plain four steps and every row is copied as it is: a class already stored ('large' etc.) stays valid and no value changes.
-- Apply it to preview and production BEFORE the Worker that can write 'big' is deployed: until then a 'big' insert fails the old CHECK.
-- Reversible: rebuild again with the five-class CHECK (a row holding 'big' would have to be set to NULL or 'large' first).
CREATE TABLE catalog_art_new (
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
  scale TEXT CHECK (scale IS NULL OR scale IN ('tiny', 'small', 'medium', 'big', 'large', 'huge')),
  PRIMARY KEY (game_id, entry_id)
);
INSERT INTO catalog_art_new (game_id, entry_id, name, kind, state, prompt, look, hash, reason, model, started_at, ended_at, scale)
  SELECT game_id, entry_id, name, kind, state, prompt, look, hash, reason, model, started_at, ended_at, scale FROM catalog_art;
DROP TABLE catalog_art;
ALTER TABLE catalog_art_new RENAME TO catalog_art;
