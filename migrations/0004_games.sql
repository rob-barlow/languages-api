-- 1v1 matches. See the spec: language-learning-apps/docs/specs/versus-game.md
-- Apply locally:  npm run db:migrate:local
-- Apply to prod:  npm run db:migrate:remote

-- One row per match, written when the match is created ('open') and completed when it ends. The match itself lives
-- in a Durable Object; this table is the record that outlives it, so results history, a wins board or ratings can
-- be added later without losing past games. Nothing reads it yet.
-- A match is identified by (code, created_at): codes are reused only long after a match is over.
CREATE TABLE games (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  code          TEXT    NOT NULL,
  lang          TEXT    NOT NULL,                          -- 'fr' | 'it' | 'es'
  settings      TEXT    NOT NULL,                          -- JSON, e.g. {"maxRank":300}
  host_sub      TEXT    NOT NULL REFERENCES users (sub),
  guest_sub     TEXT    REFERENCES users (sub),            -- null until someone joins
  status        TEXT    NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'finished', 'expired')),
  host_correct  INTEGER,                                   -- correct answers, set when finished
  guest_correct INTEGER,
  winner        TEXT    CHECK (winner IN ('host', 'guest', 'draw')),
  reason        TEXT    CHECK (reason IN ('lead', 'time', 'sudden_death')),
  created_at    INTEGER NOT NULL,                          -- unix seconds
  ended_at      INTEGER
);
CREATE UNIQUE INDEX games_match ON games (code, created_at);
CREATE INDEX games_host ON games (host_sub, created_at);
CREATE INDEX games_guest ON games (guest_sub, created_at);
