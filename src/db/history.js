// What the knowledge feature reads and writes (decision 0011): the digest of a player's answers, their "I already
// know this" claims, and the one-off upload of a signed-out player's local history. SQL for all three lives here.
//
// The digest is *derived* from the answers log (never stored): one row per item, tier and UTC day, saying whether the
// item was got right and/or wrong with that tier that day. The browser turns it into levels (src/lib/knowledge.js there).
//
// Everything here is about one deck (verbs, phrases...). The column that holds an item's key is called `verb` for
// historical reasons (see migration 0010); it holds the key of whatever the deck's items are.

import { upsertUser } from "./users.js";
import { HISTORY } from "../config.js";

// -> [{ item, tier, day, right, wrong }], ordered by item, tier, day.
//   - Only meaning questions, only real answers (`source = 'answer'`, so the points import is left out).
//   - tier: picked from options = 'choice', else typed, named by direction.
//   - "Count as correct" (a correct row with correction = 1) cancels one wrong answer that day for the same verb and
//     tier, and is not itself a success. Cancelling by count is the same as voiding the latest miss: all that matters
//     is whether any miss is left over.
//   - The player's uploaded history (history_import) is added, merging rows that share an item, tier and day.
//   - Capped: the latest DAYS_PER_VERB_TIER days of each item and tier, and at most MAX_ROWS rows. The caps are per
//     deck, because a read is, so a long history in one deck cannot push another out.
export async function digest(db, sub, lang, deck) {
  const { results } = await db
    .prepare(
      `WITH daily AS (
         SELECT verb,
                CASE WHEN format = 'choice' THEN 'choice' WHEN dir = 'en-fr' THEN 'typed-en-fr' ELSE 'typed-fr-en' END AS tier,
                date(created_at, 'unixepoch') AS day,
                MAX(correct = 1 AND correction = 0) AS got_right,
                (SUM(correct = 0) - SUM(correction = 1)) > 0 AS got_wrong
         FROM answers
         WHERE user_sub = ?1 AND lang = ?2 AND deck = ?5 AND mode = 'meaning' AND source = 'answer'
         GROUP BY verb, tier, day
         UNION ALL
         SELECT verb, tier, day, got_right, got_wrong FROM history_import WHERE user_sub = ?1 AND lang = ?2 AND deck = ?5
       ),
       merged AS (
         SELECT verb, tier, day, MAX(got_right) AS got_right, MAX(got_wrong) AS got_wrong
         FROM daily GROUP BY verb, tier, day
       ),
       ranked AS (
         SELECT *, ROW_NUMBER() OVER (PARTITION BY verb, tier ORDER BY day DESC) AS n FROM merged
       )
       SELECT verb, tier, day, got_right, got_wrong FROM ranked
       WHERE n <= ?3 ORDER BY verb, tier, day LIMIT ?4`,
    )
    .bind(sub, lang, HISTORY.DAYS_PER_VERB_TIER, HISTORY.MAX_ROWS, deck)
    .all();
  return results.map(r => ({ item: r.verb, tier: r.tier, day: r.day, right: r.got_right === 1, wrong: r.got_wrong === 1 }));
}

// -> [{ item, day }]
export async function listClaims(db, sub, lang, deck) {
  const { results } = await db
    .prepare("SELECT verb, day FROM claims WHERE user_sub = ?1 AND lang = ?2 AND deck = ?3 ORDER BY verb")
    .bind(sub, lang, deck)
    .all();
  return results.map(r => ({ item: r.verb, day: r.day }));
}

// Claims an item as known on `day`. Claiming again keeps the first date (the claim is only ever undone by deleting it).
// -> the claim as stored, { item, day }.
export async function setClaim(db, user, lang, deck, item, day, now) {
  await db.batch([
    upsertUser(db, user),
    db
      .prepare(
        `INSERT INTO claims (user_sub, lang, deck, verb, day, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6)
         ON CONFLICT (user_sub, lang, deck, verb) DO NOTHING`,
      )
      .bind(user.sub, lang, deck, item, day, now),
  ]);
  const row = await db
    .prepare("SELECT verb, day FROM claims WHERE user_sub = ?1 AND lang = ?2 AND deck = ?3 AND verb = ?4")
    .bind(user.sub, lang, deck, item)
    .first();
  return { item: row.verb, day: row.day };
}

export async function deleteClaim(db, sub, lang, deck, item) {
  await db.prepare("DELETE FROM claims WHERE user_sub = ?1 AND lang = ?2 AND deck = ?3 AND verb = ?4").bind(sub, lang, deck, item).run();
}

export class AlreadyImportedError extends Error {}

// Stores a signed-out player's local history and claims for one deck, once per user, language and deck (so a player who
// brought their verbs over can still bring over phrases they practised since). `rows` and `claims` are already
// validated and merged. A claim the account already has keeps its own date.
// The rows go in as one JSON parameter (D1 allows only 100 bound values per statement). Two simultaneous uploads could
// both pass the "already done" check, but they would collide on the primary key, and the data is only the player's own.
// -> { rows, claims }: how many of each were stored.
export async function importHistory(db, user, lang, deck, { rows, claims = [] }, now) {
  const existing = await db
    .prepare("SELECT 1 AS found FROM history_import WHERE user_sub = ?1 AND lang = ?2 AND deck = ?3 LIMIT 1")
    .bind(user.sub, lang, deck)
    .first();
  if (existing) throw new AlreadyImportedError();
  if (rows.length === 0 && claims.length === 0) return { rows: 0, claims: 0 };

  try {
    await db.batch([
      upsertUser(db, user),
      db
        .prepare(
          `INSERT INTO history_import (user_sub, lang, deck, verb, tier, day, got_right, got_wrong)
           SELECT ?1, ?2, ?4, json_extract(value, '$.item'), json_extract(value, '$.tier'), json_extract(value, '$.day'),
                  json_extract(value, '$.right'), json_extract(value, '$.wrong')
           FROM json_each(?3)`,
        )
        .bind(user.sub, lang, JSON.stringify(rows.map(r => ({ ...r, right: r.right ? 1 : 0, wrong: r.wrong ? 1 : 0 }))), deck),
      db
        .prepare(
          `INSERT INTO claims (user_sub, lang, deck, verb, day, created_at)
           SELECT ?1, ?2, ?5, json_extract(value, '$.item'), json_extract(value, '$.day'), ?4 FROM json_each(?3)
           WHERE true ON CONFLICT (user_sub, lang, deck, verb) DO NOTHING`,
        )
        .bind(user.sub, lang, JSON.stringify(claims), now, deck),
    ]);
  } catch (err) {
    if (/UNIQUE/i.test(String(err?.message))) throw new AlreadyImportedError();
    throw err;
  }
  return { rows: rows.length, claims: claims.length };
}
