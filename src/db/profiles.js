// The profiles table: the opt-in public name shown on the scoreboard.

import { upsertUser } from "./users.js";

export class NameTakenError extends Error {}

// -> { displayName, public } (displayName is null until the user picks one)
export async function getProfile(db, sub) {
  const row = await db.prepare("SELECT display_name, public FROM profiles WHERE user_sub = ?1").bind(sub).first();
  return row ? { displayName: row.display_name, public: row.public === 1 } : { displayName: null, public: false };
}

// Creates or updates the profile. Throws NameTakenError if someone else already has the name (any letter case).
export async function saveProfile(db, user, { displayName, public: isPublic }, now) {
  try {
    await db.batch([
      upsertUser(db, user),
      db
        .prepare(
          `INSERT INTO profiles (user_sub, display_name, public, updated_at) VALUES (?1, ?2, ?3, ?4)
           ON CONFLICT (user_sub) DO UPDATE SET
             display_name = excluded.display_name, public = excluded.public, updated_at = excluded.updated_at`,
        )
        .bind(user.sub, displayName, isPublic ? 1 : 0, now),
    ]);
  } catch (err) {
    const message = String(err?.message);
    if (/UNIQUE/i.test(message) && /display_name/i.test(message)) throw new NameTakenError();
    throw err;
  }
}
