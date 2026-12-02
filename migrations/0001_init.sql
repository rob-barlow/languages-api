-- Initial schema.
-- Apply locally:  npm run db:migrate:local
-- Apply to prod:  npm run db:migrate:remote

-- One row per person who has saved data. `sub` is Google's stable user id (from the auth service).
CREATE TABLE users (
  sub        TEXT PRIMARY KEY,
  name       TEXT,
  picture    TEXT,
  created_at INTEGER NOT NULL            -- unix seconds
);

-- Which pile a user has put a verb in. No row = not sorted yet.
-- `lang` is validated by the API (see src/config.js), not by the database, so adding a
-- language needs no migration.
CREATE TABLE piles (
  user_sub   TEXT    NOT NULL REFERENCES users (sub),
  lang       TEXT    NOT NULL,           -- 'fr' | 'it' | 'es'
  verb       TEXT    NOT NULL,           -- the lemma, e.g. 'être'
  pile       TEXT    NOT NULL CHECK (pile IN ('dont', 'sometimes', 'always')),
  updated_at INTEGER NOT NULL,           -- unix seconds
  PRIMARY KEY (user_sub, lang, verb)
);
