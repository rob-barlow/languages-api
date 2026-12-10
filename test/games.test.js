// The games table (src/db/games.js), run as real SQL against the real migrations (in-memory SQLite).

import test from "node:test";
import assert from "node:assert/strict";
import { completeGame, createGame, createRematch, expireGame, headToHead, openGamesOf } from "../src/db/games.js";
import { upsertUser } from "../src/db/users.js";
import { applyAnswer, buildCards, newMatch, startMatch, timeUp } from "../src/game/rules.js";
import { createTestDb } from "../test-helpers/d1.js";

const host = { sub: "host", name: "Hana", picture: null };
const guest = { sub: "guest", name: "Gus", picture: null };
const CREATED = 1_800_000_000;
const settings = { bands: [100, 300] };

const row = (db, code = "ABC234") => db.prepare("SELECT * FROM games WHERE code = ?1").bind(code).first();

// A finished rules.js match: the host won by 5 ahead.
function hostWinsByLead() {
  let match = startMatch(newMatch(buildCards([100, 300])), 0);
  for (let i = 0; i < 5; i++) {
    const at = match.startAt + i * 600;
    match = applyAnswer(match, 1, { n: i, correct: true }, at).match;
  }
  assert.equal(match.phase, "finished");
  return match;
}

async function setup() {
  const db = createTestDb();
  await createGame(db, host, { code: "ABC234", lang: "fr", settings }, CREATED);
  await db.batch([upsertUser(db, guest)]); // the guest's user row (the socket route does this when they connect)
  return db;
}

test("a new match is an open row that also creates the host's user row", async () => {
  const db = await setup();
  const game = await row(db);
  assert.equal(game.status, "open");
  assert.deepEqual(
    [game.lang, game.host_sub, game.guest_sub, game.created_at, game.winner, game.ended_at],
    ["fr", "host", null, CREATED, null, null],
  );
  assert.deepEqual(JSON.parse(game.settings), settings);
  assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM users WHERE sub = 'host'").first()).n, 1);
});

test("the same code can be used again, but only at a different time", async () => {
  const db = await setup();
  await createGame(db, host, { code: "ABC234", lang: "fr", settings }, CREATED + 86400); // reused a day later
  assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM games").first()).n, 2);
  await assert.rejects(createGame(db, host, { code: "ABC234", lang: "fr", settings }, CREATED)); // same match twice
});

test("finishing a match records both scores, the winner, the reason and the guest", async () => {
  const db = await setup();
  const done = await completeGame(db, { code: "ABC234", createdAt: CREATED, guestSub: "guest", match: hostWinsByLead() }, CREATED + 40);
  assert.equal(done, true);
  const game = await row(db);
  assert.deepEqual(
    [game.status, game.host_correct, game.guest_correct, game.winner, game.reason, game.guest_sub, game.ended_at],
    ["finished", 5, 0, "host", "lead", "guest", CREATED + 40],
  );
});

test("a draw is recorded as a draw, and a guest win as 'guest'", async () => {
  const db = await setup();
  await createGame(db, host, { code: "DRAW22", lang: "es", settings }, CREATED);
  const started = startMatch(newMatch(buildCards([100, 300])), 0);
  const sudden = timeUp(started, started.endsAt);
  const draw = timeUp(sudden, sudden.suddenEndsAt);
  await completeGame(db, { code: "DRAW22", createdAt: CREATED, guestSub: "guest", match: draw }, CREATED + 70);
  const drawn = await row(db, "DRAW22");
  assert.deepEqual([drawn.winner, drawn.reason, drawn.host_correct, drawn.guest_correct], ["draw", "sudden_death", 0, 0]);

  await createGame(db, host, { code: "GUEST2", lang: "it", settings }, CREATED);
  const guestWins = applyAnswer(sudden, 2, { n: 0, correct: true }, sudden.endsAt + 1000).match;
  await completeGame(db, { code: "GUEST2", createdAt: CREATED, guestSub: "guest", match: guestWins }, CREATED + 50);
  const won = await row(db, "GUEST2");
  assert.deepEqual([won.winner, won.reason, won.host_correct, won.guest_correct], ["guest", "sudden_death", 0, 1]);
});

test("a result is written once: recording again changes nothing", async () => {
  const db = await setup();
  const first = { code: "ABC234", createdAt: CREATED, guestSub: "guest", match: hostWinsByLead() };
  assert.equal(await completeGame(db, first, CREATED + 40), true);
  assert.equal(await completeGame(db, first, CREATED + 99), false);
  assert.equal((await row(db)).ended_at, CREATED + 40);
});

test("completing a match that has no row does nothing", async () => {
  const db = await setup();
  assert.equal(await completeGame(db, { code: "ZZZZZZ", createdAt: CREATED, guestSub: "guest", match: hostWinsByLead() }, CREATED), false);
  assert.equal(await completeGame(db, { code: "ABC234", createdAt: CREATED + 1, guestSub: "guest", match: hostWinsByLead() }, CREATED), false);
});

test("a match nobody finished expires, keeping the guest if one had arrived", async () => {
  const db = await setup();
  assert.equal(await expireGame(db, { code: "ABC234", createdAt: CREATED, guestSub: null }, CREATED + 600), true);
  const game = await row(db);
  assert.deepEqual([game.status, game.guest_sub, game.winner, game.ended_at], ["expired", null, null, CREATED + 600]);
  assert.equal(await expireGame(db, { code: "ABC234", createdAt: CREATED, guestSub: null }, CREATED + 700), false);
  // and a finished match can no longer be expired
  await createGame(db, host, { code: "FIN222", lang: "fr", settings }, CREATED);
  await completeGame(db, { code: "FIN222", createdAt: CREATED, guestSub: "guest", match: hostWinsByLead() }, CREATED + 40);
  assert.equal(await expireGame(db, { code: "FIN222", createdAt: CREATED, guestSub: "guest" }, CREATED + 600), false);
  assert.equal((await row(db, "FIN222")).status, "finished");
});

test("a host's unfinished matches are listed, and only theirs", async () => {
  const db = await setup();
  await createGame(db, host, { code: "TWO222", lang: "es", settings }, CREATED + 5);
  await createGame(db, guest, { code: "OTHER2", lang: "fr", settings }, CREATED + 6); // someone else's
  await createGame(db, host, { code: "FIN222", lang: "fr", settings }, CREATED + 7);
  await completeGame(db, { code: "FIN222", createdAt: CREATED + 7, guestSub: "guest", match: hostWinsByLead() }, CREATED + 40);
  await expireGame(db, { code: "ABC234", createdAt: CREATED, guestSub: null }, CREATED + 600);
  assert.deepEqual(await openGamesOf(db, "host"), [{ code: "TWO222", createdAt: CREATED + 5 }]);
  assert.deepEqual(await openGamesOf(db, "guest"), [{ code: "OTHER2", createdAt: CREATED + 6 }]);
  assert.deepEqual(await openGamesOf(db, "nobody"), []);
});

test("expiring with no guest named keeps a guest who had already joined", async () => {
  const db = await setup();
  await db.prepare("UPDATE games SET guest_sub = 'guest' WHERE code = 'ABC234'").run();
  await expireGame(db, { code: "ABC234", createdAt: CREATED, guestSub: null }, CREATED + 60);
  assert.equal((await row(db)).guest_sub, "guest");
});

test("the table refuses nonsense: unknown status, winner or reason, and a guest with no user row", async () => {
  const db = await setup();
  const bad = sql => assert.throws(() => db.sqlite.exec(sql), /constraint/i, sql);
  bad("UPDATE games SET status = 'cancelled'");
  bad("UPDATE games SET winner = 'both'");
  bad("UPDATE games SET reason = 'quit'");
  bad("UPDATE games SET guest_sub = 'nobody'"); // foreign key to users
});

test("a rematch is a new open row for the same code, so each game keeps its own result", async () => {
  const db = await setup();
  await completeGame(db, { code: "ABC234", createdAt: CREATED, guestSub: "guest", match: hostWinsByLead() }, CREATED + 60);
  await createRematch(db, { code: "ABC234", lang: "fr", settings, hostSub: "host" }, CREATED + 100);
  const { results } = await db.prepare("SELECT status, created_at FROM games WHERE code = 'ABC234' ORDER BY created_at").all();
  assert.deepEqual(results.map(r => [r.status, r.created_at]), [["finished", CREATED], ["open", CREATED + 100]]);
  // the new game can be completed on its own, and the first one is not touched
  const done = await completeGame(db, { code: "ABC234", createdAt: CREATED + 100, guestSub: "guest", match: hostWinsByLead() }, CREATED + 200);
  assert.equal(done, true);
  assert.equal((await completeGame(db, { code: "ABC234", createdAt: CREATED, guestSub: "guest", match: hostWinsByLead() }, CREATED + 300)), false);
  // the same (code, createdAt) cannot be used twice
  await assert.rejects(createRematch(db, { code: "ABC234", lang: "fr", settings, hostSub: "host" }, CREATED + 100));
});

test("a forfeit can be recorded (the reason column accepts it), and the migration kept the old rows", async () => {
  const db = await setup();
  await createGame(db, host, { code: "FORFEI", lang: "fr", settings }, CREATED + 5);
  const match = { ...startMatch(newMatch(buildCards([100])), 0), phase: "finished", winner: 2, reason: "forfeit" };
  assert.equal(await completeGame(db, { code: "FORFEI", createdAt: CREATED + 5, guestSub: "guest", match }, CREATED + 99), true);
  const game = await row(db, "FORFEI");
  assert.deepEqual([game.status, game.winner, game.reason], ["finished", "guest", "forfeit"]);
  assert.equal((await row(db, "ABC234")).status, "open"); // the table was rebuilt, and this row is still there
  await assert.rejects(db.prepare("UPDATE games SET reason = 'cheating' WHERE code = 'FORFEI'").run()); // still checked
});

// ---------------------------------------------------------------- head to head

// A finished game between two players that `winner` won (1 = the host, 2 = the guest, null = a draw).
let nextCode = 0;
async function played(db, hostUser, guestUser, winner, { lang = "fr", reason = "lead", at = CREATED } = {}) {
  const code = `REC${String(nextCode++).padStart(3, "0")}`;
  await createGame(db, hostUser, { code, lang, settings }, at);
  await db.batch([upsertUser(db, guestUser)]);
  const match = { ...startMatch(newMatch(buildCards([100])), 0), phase: "finished", winner, reason };
  await completeGame(db, { code, createdAt: at, guestSub: guestUser.sub, match }, at + 60);
}

test("head to head counts each player's wins and the draws, whichever seat they had", async () => {
  const db = createTestDb();
  assert.deepEqual(await headToHead(db, "host", "guest", "fr"), { host: 0, guest: 0, draws: 0 }); // never played
  await played(db, host, guest, 1, { at: CREATED });
  await played(db, host, guest, 1, { at: CREATED + 100 });
  await played(db, guest, host, 1, { at: CREATED + 200 }); // Gus was the host this time and won
  await played(db, guest, host, 2, { at: CREATED + 300 }); // Gus hosted and Hana won
  await played(db, host, guest, null, { at: CREATED + 400 });
  assert.deepEqual(await headToHead(db, "host", "guest", "fr"), { host: 3, guest: 1, draws: 1 });
  // the same record whichever of them is asked about first, just the other way round
  assert.deepEqual(await headToHead(db, "guest", "host", "fr"), { host: 1, guest: 3, draws: 1 });
});

test("a forfeit is a win for the player who stayed", async () => {
  const db = createTestDb();
  await played(db, host, guest, 2, { reason: "forfeit" }); // the host left
  assert.deepEqual(await headToHead(db, "host", "guest", "fr"), { host: 0, guest: 1, draws: 0 });
});

test("head to head ignores other languages, unfinished games and other opponents", async () => {
  const db = createTestDb();
  const third = { sub: "third", name: "Tess", picture: null };
  await played(db, host, guest, 1, { lang: "es" });
  await played(db, host, third, 1);
  await createGame(db, host, { code: "OPEN22", lang: "fr", settings }, CREATED); // still open
  await createGame(db, host, { code: "GONE22", lang: "fr", settings }, CREATED + 1);
  await expireGame(db, { code: "GONE22", createdAt: CREATED + 1, guestSub: "guest" }, CREATED + 9);
  assert.deepEqual(await headToHead(db, "host", "guest", "fr"), { host: 0, guest: 0, draws: 0 });
  assert.deepEqual(await headToHead(db, "host", "guest", "es"), { host: 1, guest: 0, draws: 0 });
  assert.deepEqual(await headToHead(db, "host", "third", "fr"), { host: 1, guest: 0, draws: 0 });
});
