-- How a meaning question was answered: typed (the default, and every answer so far) or picked from a few choices.
-- Multiple choice is easier than typing, so it pays less (decision 0009 in language-learning-apps/docs).
-- A column rather than a third `mode`, because SQLite cannot change the CHECK on `mode` without rebuilding the table.
-- Apply locally:  npm run db:migrate:local
-- Apply to prod:  npm run db:migrate:remote

ALTER TABLE answers ADD COLUMN format TEXT NOT NULL DEFAULT 'typed' CHECK (format IN ('typed', 'choice'));
