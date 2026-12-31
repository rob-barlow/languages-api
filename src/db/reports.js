// The answer_reports table: players' reports that an answer should have counted. Only the owner reads them
// (through the review script); no endpoint returns them.

import { dayStart } from "../points.js";
import { upsertUser } from "./users.js";

// How many reports this user has sent since 00:00 UTC today (for the daily limit).
export async function countReportsToday(db, sub, now) {
  const row = await db
    .prepare("SELECT COUNT(*) AS n FROM answer_reports WHERE user_sub = ?1 AND created_at >= ?2")
    .bind(sub, dayStart(now))
    .first();
  return row.n;
}

// Stores a report. Sending the same report again changes nothing. -> true if it was new, false if it was a repeat.
export async function addReport(db, user, lang, report, now) {
  const [, insert] = await db.batch([
    upsertUser(db, user),
    db
      .prepare(
        `INSERT OR IGNORE INTO answer_reports (user_sub, lang, deck, verb, mode, dir, tense, person, typed, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)`,
      )
      .bind(user.sub, lang, report.deck, report.item, report.mode, report.dir, report.tense, report.person, report.typed, now),
  ]);
  return insert.meta.changes === 1;
}
