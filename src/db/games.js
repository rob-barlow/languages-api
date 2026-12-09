// The games table: the permanent record of 1v1 matches. The match itself lives in the Match Durable Object
// (game/match.js); a match is identified here by its (code, created_at).

import { upsertUser } from "./users.js";

// Records a new, open match. `createdAt` is unix seconds and is also kept by the Durable Object.
export async function createGame(db, host, { code, lang, settings }, createdAt) {
  await db.batch([
    upsertUser(db, host),
    db
      .prepare("INSERT INTO games (code, lang, settings, host_sub, created_at) VALUES (?1, ?2, ?3, ?4, ?5)")
      .bind(code, lang, JSON.stringify(settings), host.sub, createdAt),
  ]);
}

// A rematch is a new game in the same room: a new open row for the same code (and so the same players and settings),
// with a later `createdAt`. The host's user row exists already, from the first game.
export async function createRematch(db, { code, lang, settings, hostSub }, createdAt) {
  await db
    .prepare("INSERT INTO games (code, lang, settings, host_sub, created_at) VALUES (?1, ?2, ?3, ?4, ?5)")
    .bind(code, lang, JSON.stringify(settings), hostSub, createdAt)
    .run();
}

// 'host' | 'guest' | 'draw' for a finished rules.js match.
const winnerName = winner => (winner === 1 ? "host" : winner === 2 ? "guest" : "draw");

// Completes an open match with its result (`match` is the finished rules.js match). -> true if a row was updated,
// false if there was none or it was already completed, so recording twice is harmless.
export async function completeGame(db, { code, createdAt, guestSub, match }, now) {
  const [host, guest] = match.players;
  const result = await db
    .prepare(
      `UPDATE games SET status = 'finished', guest_sub = ?3, host_correct = ?4, guest_correct = ?5,
                        winner = ?6, reason = ?7, ended_at = ?8
       WHERE code = ?1 AND created_at = ?2 AND status = 'open'`,
    )
    .bind(code, createdAt, guestSub, host.correct, guest.correct, winnerName(match.winner), match.reason, now)
    .run();
  return result.meta.changes === 1;
}

// A host's matches that are not finished yet (waiting, or being played), as { code, createdAt }.
export async function openGamesOf(db, hostSub) {
  const { results } = await db
    .prepare("SELECT code, created_at FROM games WHERE host_sub = ?1 AND status = 'open'")
    .bind(hostSub)
    .all();
  return results.map(row => ({ code: row.code, createdAt: row.created_at }));
}

// A match that nobody finished (the guest never came, or never started, or the host started another).
// `guestSub` may be null: a guest already recorded is kept. -> true if a row was updated.
export async function expireGame(db, { code, createdAt, guestSub }, now) {
  const result = await db
    .prepare(
      `UPDATE games SET status = 'expired', guest_sub = COALESCE(?3, guest_sub), ended_at = ?4
       WHERE code = ?1 AND created_at = ?2 AND status = 'open'`,
    )
    .bind(code, createdAt, guestSub, now)
    .run();
  return result.meta.changes === 1;
}
