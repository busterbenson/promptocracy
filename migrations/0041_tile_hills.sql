-- Migration 0041: how many hills a tile has (Buster's standing rule 2026-12-03 "every passed proposal is live and firing by morning"; night 13's held parts of Rickshaw rules 523.1, 524.1).
--   tiles.hills  NULL = the game has no count for this tile (every tile charted before this, and every tile a rule charts without one); a whole number from 0 = how many hills are stacked on
--                it. It is written once, when a rule's chart effect charts the tile (like tiles.entry_id, it is kept only for a newly charted tile) and read as ctx.tiles.get(x, y, z).hills.
--                The platform decides nothing about what a hill is or what the number does: a rule says (Rickshaw 523, 524, 526).
-- Additive only, no backfill (NULL is "not recorded": the rule that counts hills reads it as it needs, 523.3). Deploy order: the code selects this column, so apply it (preview, then
-- production) BEFORE the Worker deploys.
-- Down (by hand): ALTER TABLE tiles DROP COLUMN hills;
ALTER TABLE tiles ADD COLUMN hills INTEGER CHECK (hills IS NULL OR (hills >= 0 AND hills <= 20));
