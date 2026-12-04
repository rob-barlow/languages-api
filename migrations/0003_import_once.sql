-- A player can bring their signed-out points over once per language. The database enforces it, so two
-- simultaneous requests cannot both succeed.
CREATE UNIQUE INDEX answers_one_import ON answers (user_sub, lang) WHERE source = 'import';
