-- Decks beyond verbs (decision 0018 and the spec "The deck field" in language-learning-apps/docs/specs/vocab-decks.md).
-- Apply locally:  npm run db:migrate:local
-- Apply to prod:  npm run db:migrate:remote
--
-- Every row so far is about a verb, so each table gains `deck` defaulting to 'verbs' and nothing needs a backfill.
-- No CHECK on `deck`: SQLite cannot change one without rebuilding the table (see 0007), so the API checks it against
-- DECKS in config.js, and a new deck needs no migration.
--
-- The column that holds the item's key is still called `verb`, and now holds any deck's key (a phrase, a noun...).
-- It is not renamed because the code that is live between `db:migrate:remote` and `deploy` still reads it.

ALTER TABLE answers ADD COLUMN deck TEXT NOT NULL DEFAULT 'verbs';
DROP INDEX answers_user_lang_verb;
CREATE INDEX answers_user_lang_deck_verb ON answers (user_sub, lang, deck, verb);

ALTER TABLE answer_reports ADD COLUMN deck TEXT NOT NULL DEFAULT 'verbs';
DROP INDEX answer_reports_once;
CREATE UNIQUE INDEX answer_reports_once ON answer_reports
  (user_sub, lang, deck, verb, mode, COALESCE(dir, ''), COALESCE(tense, ''), COALESCE(person, -1), typed);
DROP INDEX answer_reports_review;
CREATE INDEX answer_reports_review ON answer_reports (status, lang, deck, verb);

-- The primary key of these two has to include the deck, and a primary key cannot be altered: build the new table,
-- copy the rows over (all verbs), swap.
CREATE TABLE claims_new (
  user_sub   TEXT    NOT NULL REFERENCES users (sub),
  lang       TEXT    NOT NULL,
  deck       TEXT    NOT NULL DEFAULT 'verbs',
  verb       TEXT    NOT NULL,                        -- the item's key, whatever the deck
  day        TEXT    NOT NULL,                        -- the UTC day it was made, 'YYYY-MM-DD'
  created_at INTEGER NOT NULL,                        -- unix seconds
  PRIMARY KEY (user_sub, lang, deck, verb)
);
INSERT INTO claims_new (user_sub, lang, deck, verb, day, created_at)
  SELECT user_sub, lang, 'verbs', verb, day, created_at FROM claims;
DROP TABLE claims;
ALTER TABLE claims_new RENAME TO claims;

CREATE TABLE history_import_new (
  user_sub  TEXT    NOT NULL REFERENCES users (sub),
  lang      TEXT    NOT NULL,
  deck      TEXT    NOT NULL DEFAULT 'verbs',
  verb      TEXT    NOT NULL,                         -- the item's key, whatever the deck
  tier      TEXT    NOT NULL CHECK (tier IN ('choice', 'typed-fr-en', 'typed-en-fr')),
  day       TEXT    NOT NULL,                         -- 'YYYY-MM-DD' (UTC)
  got_right INTEGER NOT NULL CHECK (got_right IN (0, 1)),
  got_wrong INTEGER NOT NULL CHECK (got_wrong IN (0, 1)),
  PRIMARY KEY (user_sub, lang, deck, verb, tier, day)
);
INSERT INTO history_import_new (user_sub, lang, deck, verb, tier, day, got_right, got_wrong)
  SELECT user_sub, lang, 'verbs', verb, tier, day, got_right, got_wrong FROM history_import;
DROP TABLE history_import;
ALTER TABLE history_import_new RENAME TO history_import;
