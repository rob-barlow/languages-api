import test from "node:test";
import assert from "node:assert/strict";
import { applyDailyCardCap, dayStart, limitMessage, pointsFor, weekStart } from "../src/points.js";

test("points: 100 for a meaning into English, 150 out of English, 100 for conjugation", () => {
  assert.equal(pointsFor({ mode: "meaning", dir: "fr-en", correct: true }), 100);
  assert.equal(pointsFor({ mode: "meaning", dir: "en-fr", correct: true }), 150);
  assert.equal(pointsFor({ mode: "conj", dir: null, correct: true }), 100);
});

test("points: a meaning question picked from options pays 50 either way, and only when right", () => {
  assert.equal(pointsFor({ mode: "meaning", dir: "fr-en", format: "choice", correct: true }), 50);
  assert.equal(pointsFor({ mode: "meaning", dir: "en-fr", format: "choice", correct: true }), 50);
  assert.equal(pointsFor({ mode: "meaning", dir: "en-fr", format: "choice", correct: false }), 0);
  assert.equal(pointsFor({ mode: "meaning", dir: "en-fr", format: "typed", correct: true }), 150); // typed is as before
  assert.equal(applyDailyCardCap(pointsFor({ mode: "meaning", dir: "fr-en", format: "choice", correct: true }), 3), 5); // 10% after 3
});

test("points: wrong answers earn nothing", () => {
  assert.equal(pointsFor({ mode: "meaning", dir: "en-fr", correct: false }), 0);
  assert.equal(pointsFor({ mode: "conj", dir: null, correct: false }), 0);
});

test("daily card cap: full points for the first 3 correct answers, 10% after", () => {
  for (const times of [0, 1, 2]) assert.equal(applyDailyCardCap(150, times), 150);
  assert.equal(applyDailyCardCap(150, 3), 15);
  assert.equal(applyDailyCardCap(100, 3), 10);
  assert.equal(applyDailyCardCap(100, 50), 10);
});

const utc = iso => Date.parse(iso) / 1000;

test("weeks start on Monday 00:00 UTC", () => {
  const monday = utc("2026-11-30T00:00:00Z"); // a Monday
  assert.equal(weekStart(monday), monday);
  assert.equal(weekStart(utc("2026-12-02T15:30:00Z")), monday); // Wednesday
  assert.equal(weekStart(utc("2026-12-06T23:59:59Z")), monday); // Sunday night
  assert.equal(weekStart(utc("2026-12-07T00:00:00Z")), utc("2026-12-07T00:00:00Z")); // next Monday
  assert.equal(new Date(weekStart(utc("2026-12-04T12:00:00Z")) * 1000).getUTCDay(), 1);
});

test("days start at 00:00 UTC", () => {
  assert.equal(dayStart(utc("2026-12-04T23:59:59Z")), utc("2026-12-04T00:00:00Z"));
});

test("limits: 30 a minute and 1,000 a day", () => {
  assert.equal(limitMessage({ lastMinute: 29, today: 999 }), null);
  assert.match(limitMessage({ lastMinute: 30, today: 30 }), /slow down/);
  assert.match(limitMessage({ lastMinute: 0, today: 1000 }), /Daily/);
});
