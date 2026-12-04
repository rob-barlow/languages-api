// Runs the real SQL from src/db/answers.js against the real migrations (in-memory SQLite).

import test from "node:test";
import assert from "node:assert/strict";
import { countRecent, getScore, recordAnswer } from "../src/db/answers.js";
import { createTestDb } from "../test-helpers/d1.js";
import { weekStart } from "../src/points.js";

const user = { sub: "u1", name: "Rob", picture: null };
const NOW = Date.parse("2026-12-02T12:00:00Z") / 1000; // a Wednesday
const meaning = { verb: "être", mode: "meaning", dir: "fr-en", tense: null, correct: true };

test("a correct answer is logged and added to the total and the week", async () => {
  const db = createTestDb();
  assert.equal(await recordAnswer(db, user, "fr", meaning, 100, NOW), 100);
  assert.equal(await recordAnswer(db, user, "fr", meaning, 100, NOW + 5), 200);
  assert.deepEqual(await getScore(db, "u1", "fr", NOW + 5), { total: 200, week: 200 });
  assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM answers").first()).n, 2);
});

test("a wrong answer is logged but earns nothing", async () => {
  const db = createTestDb();
  assert.equal(await recordAnswer(db, user, "fr", { ...meaning, correct: false }, 0, NOW), 0);
  assert.deepEqual(await getScore(db, "u1", "fr", NOW), { total: 0, week: 0 });
  const row = await db.prepare("SELECT correct, points FROM answers").first();
  assert.deepEqual({ ...row }, { correct: 0, points: 0 });
});

test("languages are scored separately", async () => {
  const db = createTestDb();
  await recordAnswer(db, user, "fr", meaning, 100, NOW);
  await recordAnswer(db, user, "es", meaning, 150, NOW);
  assert.equal((await getScore(db, "u1", "fr", NOW)).total, 100);
  assert.equal((await getScore(db, "u1", "es", NOW)).total, 150);
  assert.equal((await getScore(db, "u1", "it", NOW)).total, 0);
});

test("the weekly figure restarts on a new week, the total keeps growing", async () => {
  const db = createTestDb();
  await recordAnswer(db, user, "fr", meaning, 100, NOW);
  const nextWeek = weekStart(NOW) + 7 * 86400 + 60;
  assert.deepEqual(await getScore(db, "u1", "fr", nextWeek), { total: 100, week: 0 }); // stale week reads as 0
  await recordAnswer(db, user, "fr", meaning, 150, nextWeek);
  assert.deepEqual(await getScore(db, "u1", "fr", nextWeek), { total: 250, week: 150 });
});

test("users do not see each other's points", async () => {
  const db = createTestDb();
  await recordAnswer(db, user, "fr", meaning, 100, NOW);
  await recordAnswer(db, { sub: "u2", name: "Ann", picture: null }, "fr", meaning, 150, NOW);
  assert.equal((await getScore(db, "u1", "fr", NOW)).total, 100);
  assert.equal((await getScore(db, "u2", "fr", NOW)).total, 150);
});

test("countRecent counts the last minute and today", async () => {
  const db = createTestDb();
  await recordAnswer(db, user, "fr", meaning, 100, NOW - 3600); // an hour ago, same day
  await recordAnswer(db, user, "fr", meaning, 100, NOW - 30);
  await recordAnswer(db, user, "fr", meaning, 100, NOW - 10);
  assert.deepEqual(await countRecent(db, "u1", NOW), { lastMinute: 2, today: 3 });
  assert.deepEqual(await countRecent(db, "u2", NOW), { lastMinute: 0, today: 0 });
});

test("a failed batch leaves nothing half-written", async () => {
  const db = createTestDb();
  await assert.rejects(recordAnswer(db, user, "fr", { ...meaning, mode: "nonsense" }, 100, NOW)); // violates the CHECK
  assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM scores").first()).n, 0);
  assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM answers").first()).n, 0);
});
