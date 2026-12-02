// The piles table: which pile each user has put each verb in, per language.
// Every function takes the D1 binding first. SQL lives here and nowhere else.
//
// Writes go in a batch together with upsertUser(), which D1 runs as one transaction.

import { upsertUser } from "./users.js";

const now = () => Math.floor(Date.now() / 1000);

// -> { "être": "always", "avoir": "dont", ... }
export async function listPiles(db, sub, lang) {
  const { results } = await db
    .prepare("SELECT verb, pile FROM piles WHERE user_sub = ?1 AND lang = ?2")
    .bind(sub, lang)
    .all();
  return Object.fromEntries(results.map(row => [row.verb, row.pile]));
}

export async function setPile(db, user, lang, verb, pile) {
  await db.batch([
    upsertUser(db, user),
    db
      .prepare(
        `INSERT INTO piles (user_sub, lang, verb, pile, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5)
         ON CONFLICT (user_sub, lang, verb) DO UPDATE SET pile = excluded.pile, updated_at = excluded.updated_at`,
      )
      .bind(user.sub, lang, verb, pile, now()),
  ]);
}

export async function deletePile(db, sub, lang, verb) {
  await db
    .prepare("DELETE FROM piles WHERE user_sub = ?1 AND lang = ?2 AND verb = ?3")
    .bind(sub, lang, verb)
    .run();
}

// "Reset progress": removes every pile the user has in this language.
export async function clearPiles(db, sub, lang) {
  await db.prepare("DELETE FROM piles WHERE user_sub = ?1 AND lang = ?2").bind(sub, lang).run();
}

// One-off migration of a browser's localStorage piles. Existing server rows win: we only add
// verbs the user has no pile for yet. `entries` is [[verb, pile], ...]. Returns how many were added.
export async function importPiles(db, user, lang, entries) {
  const insert = db.prepare(
    `INSERT OR IGNORE INTO piles (user_sub, lang, verb, pile, updated_at) VALUES (?1, ?2, ?3, ?4, ?5)`,
  );
  const results = await db.batch([
    upsertUser(db, user),
    ...entries.map(([verb, pile]) => insert.bind(user.sub, lang, verb, pile, now())),
  ]);
  return results.slice(1).reduce((sum, r) => sum + r.meta.changes, 0);
}
