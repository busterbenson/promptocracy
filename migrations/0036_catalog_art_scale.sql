-- The size class a catalog drawing is drawn by on the board (art gates, Buster 2026-12-02; public/js/size-class.js, src/lib/catalog-art.js).
-- Numbered 0036: after the spellbook (0035).
--
-- The writer that gives a catalog entry its art prompt and look line also picks its size class (tiny | small | medium | large | huge): "flowers should be the
-- same size as each other unless one is supposed to be bigger or smaller". It is stored beside the prompt and look so that asking again for a drawn entry (the
-- plain --apply that follows a --stage) answers with the class that was looked at. NULL = no class (a row made before this, or a writer that gave none): the
-- board then sizes the drawing as it always did.
-- Reversible: one nullable column (down = drop it; nothing reads a row without it).
ALTER TABLE catalog_art ADD COLUMN scale TEXT CHECK (scale IS NULL OR scale IN ('tiny', 'small', 'medium', 'large', 'huge'));
