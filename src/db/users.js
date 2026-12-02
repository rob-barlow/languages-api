// The users table. A row is created the first time someone saves data, and refreshed after that,
// so the future scoreboard can show names without calling the auth service.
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
