-- Rebuilds the `scores` totals from the `answers` log (the source of truth), in case the two ever disagree.
--
--   npm run db:rebuild-scores:local      (or :remote)
--
-- total       = every point ever awarded, imports included
-- week_points = points from real answers since this week's Monday 00:00 UTC (imports never count)
-- Users with no points get no row, exactly as when the totals are kept up to date answer by answer.
-- 345600 = 4 days: the first Monday after 1970-01-01, which is when weeks are counted from.

DELETE FROM scores;

INSERT INTO scores (user_sub, lang, total, week_start, week_points, updated_at)
SELECT a.user_sub,
       a.lang,
       SUM(a.points),
       w.start,
       SUM(CASE WHEN a.source = 'answer' AND a.created_at >= w.start THEN a.points ELSE 0 END),
       w.now
FROM answers a,
     (SELECT CAST(strftime('%s', 'now') AS INTEGER) AS now,
             ((CAST(strftime('%s', 'now') AS INTEGER) - 345600) / 604800) * 604800 + 345600 AS start) AS w
GROUP BY a.user_sub, a.lang
HAVING SUM(a.points) > 0;
