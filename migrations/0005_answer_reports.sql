-- Players' reports that an answer was marked wrong but should count. The owner reviews them and approved ones go
-- into the sites' extra-answers.js files. See the spec: language-learning-apps/docs/specs/answer-feedback.md
-- Apply locally:  npm run db:migrate:local
-- Apply to prod:  npm run db:migrate:remote

CREATE TABLE answer_reports (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  user_sub   TEXT    NOT NULL REFERENCES users (sub),
  lang       TEXT    NOT NULL,                       -- 'fr' | 'it' | 'es'
  verb       TEXT    NOT NULL,
  mode       TEXT    NOT NULL CHECK (mode IN ('meaning', 'conj')),
  dir        TEXT    CHECK (dir IN ('fr-en', 'en-fr')),   -- meaning cards only
  tense      TEXT,                                   -- conjugation cards only (a tense key)
  person     INTEGER CHECK (person BETWEEN 0 AND 5), -- conjugation cards only (index into the language's persons)
  typed      TEXT    NOT NULL,                       -- what the player typed, lower case and single-spaced
  status     TEXT    NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'accepted', 'rejected')),
  created_at INTEGER NOT NULL                        -- unix seconds
);

-- One report per player per card per typed answer. The COALESCEs make the columns that do not apply (NULL) compare
-- equal, which a plain unique index would not.
CREATE UNIQUE INDEX answer_reports_once ON answer_reports
  (user_sub, lang, verb, mode, COALESCE(dir, ''), COALESCE(tense, ''), COALESCE(person, -1), typed);
-- The review script reads the new reports grouped by card.
CREATE INDEX answer_reports_review ON answer_reports (status, lang, verb);
-- The daily limit counts a player's reports since midnight.
CREATE INDEX answer_reports_user ON answer_reports (user_sub, created_at);
