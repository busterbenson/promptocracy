-- Migration 0042: a structure can be placed in one of its entry's saved drawings (capability `structures`; Rickshaw rules 529, 530, the Era Dice). Additive: every existing row keeps working.
--   structures.variant  which of the entry's saved drawings (art.saved, in order, up to 20) the board draws this one placement in. NULL = the entry's default drawing, as every
--                       structure placed before this. The board reads saved[variant % saved.length], so an entry with fewer drawings never fails.
-- Down (by hand): ALTER TABLE structures DROP COLUMN variant;
ALTER TABLE structures ADD COLUMN variant INTEGER CHECK (variant IS NULL OR (variant >= 0 AND variant <= 19));
