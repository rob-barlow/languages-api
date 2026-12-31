// The answers log and the running totals in `scores` that go with it. SQL for both lives here.
//
// Recording an answer is one atomic batch: log row, then the score update. The log is the source of truth;
// `scores` is a cache of its sums that the scoreboards read.

import { upsertUser } from "./users.js";
import { dayStart, weekStart } from "../points.js";

// How many answers this user has given in the last minute and since 00:00 UTC today (for the limits).
export async function countRecent(db, sub, now) {
  const row = await db
    .prepare(
      `SELECT COALESCE(SUM(created_at > ?2), 0) AS lastMinute, COUNT(*) AS today
       FROM answers WHERE user_sub = ?1 AND created_at >= ?3 AND source = 'answer'`,
    )
    .bind(sub, now - 60, dayStart(now))
    .first();
  return { lastMinute: row.lastMinute, today: row.today };
}

// How many correct answers this user has already given to this same card since 00:00 UTC today (for the
// per-card cap, which is per deck). `IS` rather than `=` because dir or tense is NULL for the mode they do not apply to. Typed and
// multiple choice answers to the same card are counted separately: the cap is on how often a card is ground in one way.
// Two answers arriving at the very same moment can both see the same count; the daily limit bounds that.
export async function countCardToday(db, sub, lang, answer, now) {
  const row = await db
    .prepare(
      `SELECT COUNT(*) AS n FROM answers
       WHERE user_sub = ?1 AND lang = ?2 AND deck = ?9 AND verb = ?3 AND mode = ?4 AND dir IS ?5 AND tense IS ?6 AND format = ?7
         AND correct = 1 AND source = 'answer' AND created_at >= ?8`,
    )
    .bind(sub, lang, answer.item, answer.mode, answer.dir, answer.tense, answer.format ?? "typed", dayStart(now), answer.deck)
    .first();
  return row.n;
}

// Logs one answer worth `points` and adds them to the user's totals. Returns the new all-time total
// for this language. Answers worth 0 are logged but leave the totals alone.
export async function recordAnswer(db, user, lang, answer, points, now) {
  const statements = [
    upsertUser(db, user),
    db
      .prepare(
        `INSERT INTO answers (user_sub, lang, deck, verb, mode, dir, tense, format, correct, correction, points, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)`,
      )
      .bind(
        user.sub, lang, answer.deck, answer.item, answer.mode, answer.dir, answer.tense, answer.format ?? "typed",
        answer.correct ? 1 : 0, answer.correction ? 1 : 0, points, now,
      ),
  ];

  if (points > 0) {
    // week_points restarts when the stored week is not the current one (SQLite evaluates every
    // right-hand side against the old row, so `week_start` in the CASE is the previous value).
    statements.push(
      db
        .prepare(
          `INSERT INTO scores (user_sub, lang, total, week_start, week_points, updated_at)
           VALUES (?1, ?2, ?3, ?4, ?3, ?5)
           ON CONFLICT (user_sub, lang) DO UPDATE SET
             total       = total + excluded.total,
             week_points = CASE WHEN week_start = excluded.week_start THEN week_points + excluded.week_points
                                ELSE excluded.week_points END,
             week_start  = excluded.week_start,
             updated_at  = excluded.updated_at`,
        )
        .bind(user.sub, lang, points, weekStart(now), now),
    );
  }

  await db.batch(statements);
  return (await getScore(db, user.sub, lang, now)).total;
}

export class AlreadyImportedError extends Error {}

// Brings a signed-out player's points over, once per user per language (a unique index enforces "once").
// The import is one log row with source 'import'. It raises the all-time total but never the weekly figure.
// Returns the new all-time total. `points` must already be capped by the caller.
export async function recordImport(db, user, lang, points, now) {
  try {
    await db.batch([
      upsertUser(db, user),
      db
        .prepare(
          `INSERT INTO answers (user_sub, lang, verb, mode, dir, tense, correct, points, source, created_at)
           VALUES (?1, ?2, '', 'meaning', 'fr-en', NULL, 1, ?3, 'import', ?4)`,
        )
        .bind(user.sub, lang, points, now),
      db
        .prepare(
          `INSERT INTO scores (user_sub, lang, total, week_start, week_points, updated_at)
           VALUES (?1, ?2, ?3, ?4, 0, ?5)
           ON CONFLICT (user_sub, lang) DO UPDATE SET total = total + excluded.total, updated_at = excluded.updated_at`,
        )
        .bind(user.sub, lang, points, weekStart(now), now),
    ]);
  } catch (err) {
    if (/UNIQUE/i.test(String(err?.message)) && /answers/i.test(String(err?.message))) throw new AlreadyImportedError();
    throw err;
  }
  return (await getScore(db, user.sub, lang, now)).total;
}

// -> { total, week }: all-time points, and points earned since Monday 00:00 UTC. Zeros if the user has no row.
export async function getScore(db, sub, lang, now) {
  const row = await db
    .prepare("SELECT total, week_start, week_points FROM scores WHERE user_sub = ?1 AND lang = ?2")
    .bind(sub, lang)
    .first();
  if (!row) return { total: 0, week: 0 };
  return { total: row.total, week: row.week_start === weekStart(now) ? row.week_points : 0 };
}
