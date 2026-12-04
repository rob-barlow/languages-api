// Scoreboard queries. They read the `scores` totals (one row per user per language), never the answers log,
// and only ever return a player's chosen display name, never their account name, email or picture.

import { SCOREBOARD_SIZE } from "../config.js";
import { weekStart } from "../points.js";

// The SQL for "a player's points" in this period, plus the bound values it needs.
function pointsSql(period, now) {
  return period === "week"
    ? { sum: "SUM(CASE WHEN s.week_start = ? THEN s.week_points ELSE 0 END)", args: [weekStart(now)] }
    : { sum: "SUM(s.total)", args: [] };
}
const langSql = lang => (lang === "all" ? { where: "", args: [] } : { where: "WHERE s.lang = ?", args: [lang] });
const LISTED = "JOIN profiles p ON p.user_sub = s.user_sub AND p.public = 1";

// The top players, best first: [{ sub, name, points }]
export async function topPlayers(db, { lang, period }, now) {
  const { sum, args } = pointsSql(period, now);
  const { where, args: langArgs } = langSql(lang);
  const { results } = await db
    .prepare(
      `SELECT s.user_sub AS sub, p.display_name AS name, ${sum} AS points
       FROM scores s ${LISTED} ${where}
       GROUP BY s.user_sub HAVING points > 0
       ORDER BY points DESC, p.display_name COLLATE NOCASE ASC LIMIT ?`,
    )
    .bind(...args, ...langArgs, SCOREBOARD_SIZE)
    .all();
  return results;
}

// How many listed players have strictly more points than `points` (so rank = this + 1; ties share a rank).
export async function playersAbove(db, { lang, period }, points, now) {
  const { sum, args } = pointsSql(period, now);
  const { where, args: langArgs } = langSql(lang);
  const row = await db
    .prepare(
      `SELECT COUNT(*) AS n FROM (
         SELECT ${sum} AS points FROM scores s ${LISTED} ${where} GROUP BY s.user_sub HAVING points > ?)`,
    )
    .bind(...args, ...langArgs, points)
    .first();
  return row.n;
}

// One user's own points for the board, listed or not.
export async function pointsOf(db, sub, { lang, period }, now) {
  const { sum, args } = pointsSql(period, now);
  const row = await db
    .prepare(`SELECT COALESCE(${sum}, 0) AS points FROM scores s WHERE s.user_sub = ?${lang === "all" ? "" : " AND s.lang = ?"}`)
    .bind(...args, sub, ...(lang === "all" ? [] : [lang]))
    .first();
  return row.points;
}
