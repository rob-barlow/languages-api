// The users table. The auth service creates a row at sign-in; saving data here creates it if missing and
// refreshes the name and picture. `name` and `email` are private (the email-code `name` is the start of the
// email address), so never expose them to other users: the scoreboard uses profiles.display_name instead.
//
// These functions return *prepared statements* rather than running them, so callers can put them
// in the same atomic batch as the write they belong to.

export function upsertUser(db, user) {
  return db
    .prepare(
      `INSERT INTO users (sub, name, picture, created_at)
       VALUES (?1, ?2, ?3, ?4)
       ON CONFLICT (sub) DO UPDATE SET name = excluded.name, picture = excluded.picture`,
    )
    .bind(user.sub, user.name, user.picture, Math.floor(Date.now() / 1000));
}
