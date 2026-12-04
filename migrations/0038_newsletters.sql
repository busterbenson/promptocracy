-- Migration 0038: the newsletter power (rule 106.1; capability `newsletter`; Rickshaw's The Daily Gremlin, 208.1).
--   newsletters  one row per game and day: the issue a night OWES the day it opens ('owed'), then the issue itself once Gremlin has written it ('written'). `entry` is the masthead (the catalog entry's
--                name), `rule` the rule whose night hook asked. A day whose issue could not be written ('failed' after 3 tries, 'skipped' with no key or over budget) has no issue and nothing replaces it.
--                Every written issue is kept (the last 5 are fed back to Gremlin); `text` is at most 1500 characters. `claim_id` / `claimed_at` are a try's lease: the tick that is writing the issue holds it
--                for 2 minutes (a tick killed mid-call frees it by time), so two overlapping ticks make one call and only the holder may store the result.
-- Additive only, no backfill. Deploy order: the code reads and writes this table, so apply it (preview, then production) BEFORE the Worker deploys.
-- Down (by hand): DROP TABLE newsletters;
CREATE TABLE newsletters (
  game_id TEXT NOT NULL REFERENCES games(id),
  day INTEGER NOT NULL CHECK (day >= 1),
  entry TEXT NOT NULL,
  rule INTEGER,
  status TEXT NOT NULL DEFAULT 'owed' CHECK (status IN ('owed', 'written', 'failed', 'skipped')),
  text TEXT CHECK (text IS NULL OR length(text) <= 1500),
  attempts INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  claim_id TEXT,
  claimed_at TEXT,
  created_at TEXT NOT NULL,
  written_at TEXT,
  PRIMARY KEY (game_id, day)
);
