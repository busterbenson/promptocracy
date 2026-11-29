-- Migration 0031: the stored cut-out of every drawing (rule 801.2; public/js/cutout.js is the cutter). Additive: one new table, no backfill
-- here (the operator sweep, scripts/cut-drawings.mjs, cuts the drawings that already exist; every new drawing is cut when it is drawn).
--   art_cuts  one row per drawing (hash = the ORIGINAL's SHA-256, the same key art_objects uses; the original, its hash, art_refs and every
--             game's catalog.json are untouched). The cut picture is an R2 object beside the original: tmp/cut/<hash> while the drawing is
--             unsaved, art/cut/<hash> once saved. `state` says how the cut went; only done and edge have a picture:
--               done          a clean cut          edge   the figure touches the frame (cut stored)
--               nopage        no white page (a scene, a coloured ground)   thin  a mostly white figure the page flood leaked into
--               unsupported   bytes that are not a JPEG or PNG             error  something threw (ensureCut tries again)
--             w, h: the cut picture's pixels. cx, cy, rx, top, front: its floor ellipse (public/js/floor-ellipse.js), in those pixels.
--             cleared, figure: fractions of the original, for the sweep's report. version: the cutter's CUT_VERSION; a row at an older
--             version counts as not cut.
-- No foreign key to art_objects: a drawing the catalog names may have no art_objects row, and the sweep deletes the cut row with the object row.
-- Down (by hand): DROP TABLE art_cuts;  (the views fall back to the original, and the browser cuts it as before)
CREATE TABLE art_cuts (
  hash TEXT PRIMARY KEY CHECK (length(hash) = 64 AND hash NOT GLOB '*[^0-9a-f]*'),
  version INTEGER NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('done', 'edge', 'nopage', 'thin', 'unsupported', 'error')),
  w INTEGER, h INTEGER,
  cx REAL, cy REAL, rx REAL, top REAL, front REAL,
  cleared REAL, figure REAL,
  created_at TEXT NOT NULL
);
