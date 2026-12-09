-- A player who clicks Leave during a race forfeits it: the other player wins, with the reason 'forfeit'.
-- SQLite cannot change a CHECK constraint in place, so the table is rebuilt with the new list of reasons; every
-- column, row and index stays exactly as it was.
-- Apply locally:  npm run db:migrate:local
-- Apply to prod:  npm run db:migrate:remote

CREATE TABLE games_new (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  code          TEXT    NOT NULL,
  lang          TEXT    NOT NULL,                          -- 'fr' | 'it' | 'es'
  settings      TEXT    NOT NULL,                          -- JSON, e.g. {"bands":[100,300]}
  host_sub      TEXT    NOT NULL REFERENCES users (sub),
  guest_sub     TEXT    REFERENCES users (sub),            -- null until someone joins
  status        TEXT    NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'finished', 'expired')),
  host_correct  INTEGER,                                   -- correct answers, set when finished
  guest_correct INTEGER,
  winner        TEXT    CHECK (winner IN ('host', 'guest', 'draw')),
  reason        TEXT    CHECK (reason IN ('lead', 'time', 'sudden_death', 'forfeit')),
  created_at    INTEGER NOT NULL,                          -- unix seconds
  ended_at      INTEGER
);
INSERT INTO games_new (id, code, lang, settings, host_sub, guest_sub, status, host_correct, guest_correct, winner, reason, created_at, ended_at)
  SELECT id, code, lang, settings, host_sub, guest_sub, status, host_correct, guest_correct, winner, reason, created_at, ended_at FROM games;
DROP TABLE games;
ALTER TABLE games_new RENAME TO games;
CREATE UNIQUE INDEX games_match ON games (code, created_at);
CREATE INDEX games_host ON games (host_sub, created_at);
CREATE INDEX games_guest ON games (guest_sub, created_at);
