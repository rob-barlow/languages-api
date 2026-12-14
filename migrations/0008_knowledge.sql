-- What the knowledge-tracking feature needs (decision 0011 in language-learning-apps/docs).
-- Apply locally:  npm run db:migrate:local
-- Apply to prod:  npm run db:migrate:remote

-- "Count as correct" is logged as a second, correct answer after the wrong one. This marks that second row, so the
-- knowledge digest can cancel the wrong answer it corrects instead of treating the pair as a miss and a success.
-- Rows from before this migration are not backfilled.
ALTER TABLE answers ADD COLUMN correction INTEGER NOT NULL DEFAULT 0 CHECK (correction IN (0, 1));

-- The digest reads one player's answers in one language, grouped by verb.
CREATE INDEX answers_user_lang_verb ON answers (user_sub, lang, verb);

-- "I already know this": a dated claim that a verb is Known. Deleting the row is the undo. One per verb.
-- Claims never touch points, the scoreboard or 1v1.
CREATE TABLE claims (
  user_sub   TEXT    NOT NULL REFERENCES users (sub),
  lang       TEXT    NOT NULL,
  verb       TEXT    NOT NULL,
  day        TEXT    NOT NULL,                        -- the UTC day it was made, 'YYYY-MM-DD'
  created_at INTEGER NOT NULL,                        -- unix seconds
  PRIMARY KEY (user_sub, lang, verb)
);

-- A signed-out player's local history, brought over once per language at first sign-in. The same shape as the digest:
-- one row per verb, tier and UTC day. It carries no points and is never in the answers log, which stays real answers.
CREATE TABLE history_import (
  user_sub TEXT    NOT NULL REFERENCES users (sub),
  lang     TEXT    NOT NULL,
  verb     TEXT    NOT NULL,
  tier     TEXT    NOT NULL CHECK (tier IN ('choice', 'typed-fr-en', 'typed-en-fr')),
  day      TEXT    NOT NULL,                          -- 'YYYY-MM-DD' (UTC)
  got_right INTEGER NOT NULL CHECK (got_right IN (0, 1)),
  got_wrong INTEGER NOT NULL CHECK (got_wrong IN (0, 1)),
  PRIMARY KEY (user_sub, lang, verb, tier, day)
);
