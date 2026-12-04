-- Points and scoreboard. See the spec: language-learning-apps/docs/specs/scoreboard.md
-- Apply locally:  npm run db:migrate:local
-- Apply to prod:  npm run db:migrate:remote

-- Append-only log: one row per answer (right, wrong or skipped). `points` is what was awarded at that
-- moment, so changing the point values later never rewrites history. This table is the source of truth.
CREATE TABLE answers (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  user_sub   TEXT    NOT NULL REFERENCES users (sub),
  lang       TEXT    NOT NULL,                              -- 'fr' | 'it' | 'es'
  verb       TEXT    NOT NULL,
  mode       TEXT    NOT NULL CHECK (mode IN ('meaning', 'conj')),
  dir        TEXT    CHECK (dir IN ('fr-en', 'en-fr')),     -- meaning questions only
  tense      TEXT,                                          -- conjugation questions only
  correct    INTEGER NOT NULL CHECK (correct IN (0, 1)),
  points     INTEGER NOT NULL,
  source     TEXT    NOT NULL DEFAULT 'answer' CHECK (source IN ('answer', 'import')),
  created_at INTEGER NOT NULL                               -- unix seconds
);
CREATE INDEX answers_user ON answers (user_sub, created_at);
CREATE INDEX answers_lang_time ON answers (lang, created_at);

-- Opt-in public identity. No row, or public = 0, means "not on the scoreboard".
CREATE TABLE profiles (
  user_sub     TEXT PRIMARY KEY REFERENCES users (sub),
  display_name TEXT    NOT NULL COLLATE NOCASE UNIQUE,
  public       INTEGER NOT NULL DEFAULT 0 CHECK (public IN (0, 1)),
  updated_at   INTEGER NOT NULL
);

-- Running totals, one row per user per language. The scoreboards read this table instead of summing the log.
-- It can always be rebuilt from `answers`.
CREATE TABLE scores (
  user_sub    TEXT    NOT NULL REFERENCES users (sub),
  lang        TEXT    NOT NULL,
  total       INTEGER NOT NULL DEFAULT 0,   -- all-time points (imports included)
  week_start  INTEGER NOT NULL,             -- unix seconds of the Monday 00:00 UTC that week_points belongs to
  week_points INTEGER NOT NULL DEFAULT 0,   -- points earned in that week (never includes imports)
  updated_at  INTEGER NOT NULL,
  PRIMARY KEY (user_sub, lang)
);
CREATE INDEX scores_lang_total ON scores (lang, total DESC);
