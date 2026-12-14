// Runs the real SQL from src/db/history.js (and the answers insert) against the real migrations (in-memory SQLite).

import test from "node:test";
import assert from "node:assert/strict";
import { recordAnswer } from "../src/db/answers.js";
import { AlreadyImportedError, deleteClaim, digest, importHistory, listClaims, setClaim } from "../src/db/history.js";
import { createTestDb } from "../test-helpers/d1.js";

const user = { sub: "u1", name: "Rob", picture: null };
const other = { sub: "u2", name: "Ann", picture: null };
const DAY = Date.parse("2026-12-02T12:00:00Z") / 1000;
const day = n => DAY + n * 86400; // n days after 2026-12-02 (noon UTC)

const base = { verb: "aller", mode: "meaning", dir: "fr-en", tense: null, format: "typed", correct: true, correction: false };
const answer = (db, over, at, who = user, lang = "fr") => recordAnswer(db, who, lang, { ...base, ...over }, 0, at);

test("one row per verb, tier and UTC day; the tier comes from the format and direction", async () => {
  const db = createTestDb();
  await answer(db, {}, day(0));
  await answer(db, {}, day(0) + 60); // the same day: still one row
  await answer(db, { dir: "en-fr" }, day(0));
  await answer(db, { format: "choice", correct: false }, day(0));
  await answer(db, {}, day(1));
  assert.deepEqual(await digest(db, "u1", "fr"), [
    { verb: "aller", tier: "choice", day: "2026-12-02", right: false, wrong: true },
    { verb: "aller", tier: "typed-en-fr", day: "2026-12-02", right: true, wrong: false },
    { verb: "aller", tier: "typed-fr-en", day: "2026-12-02", right: true, wrong: false },
    { verb: "aller", tier: "typed-fr-en", day: "2026-12-03", right: true, wrong: false },
  ]);
});

test("a day can be both right and wrong", async () => {
  const db = createTestDb();
  await answer(db, { correct: false }, day(0));
  await answer(db, {}, day(0) + 30);
  assert.deepEqual(await digest(db, "u1", "fr"), [{ verb: "aller", tier: "typed-fr-en", day: "2026-12-02", right: true, wrong: true }]);
});

test("the day is a UTC day: 23:59 and 00:01 are different days", async () => {
  const db = createTestDb();
  const midnight = Date.parse("2026-12-03T00:00:00Z") / 1000;
  await answer(db, {}, midnight - 60);
  await answer(db, {}, midnight + 60);
  assert.deepEqual((await digest(db, "u1", "fr")).map(r => r.day), ["2026-12-02", "2026-12-03"]);
});

test("'Count as correct' cancels the wrong answer it corrects, and is not itself a success", async () => {
  const db = createTestDb();
  await answer(db, { correct: false }, day(0));
  await answer(db, { correct: true, correction: true }, day(0) + 5);
  assert.deepEqual(await digest(db, "u1", "fr"), [{ verb: "aller", tier: "typed-fr-en", day: "2026-12-02", right: false, wrong: false }]);
});

test("a correction cancels one miss; a second, uncorrected miss still stands", async () => {
  const db = createTestDb();
  await answer(db, { correct: false }, day(0));
  await answer(db, { correct: false }, day(0) + 10);
  await answer(db, { correct: true, correction: true }, day(0) + 20);
  assert.equal((await digest(db, "u1", "fr"))[0].wrong, true);
});

test("a correction does not touch another verb or tier", async () => {
  const db = createTestDb();
  await answer(db, { correct: false, verb: "voir" }, day(0));
  await answer(db, { correct: false, dir: "en-fr" }, day(0));
  await answer(db, { correct: true, correction: true }, day(0) + 20); // corrects aller fr-en: there was no miss to cancel
  const rows = await digest(db, "u1", "fr");
  assert.equal(rows.find(r => r.verb === "voir").wrong, true);
  assert.equal(rows.find(r => r.tier === "typed-en-fr").wrong, true);
});

test("only meaning answers, only this user, only this language, and never the points import", async () => {
  const db = createTestDb();
  await answer(db, { mode: "conj", dir: null, tense: "presente" }, day(0));
  await answer(db, {}, day(0), other);
  await answer(db, {}, day(0), user, "es");
  await db.prepare("INSERT INTO answers (user_sub, lang, verb, mode, dir, correct, points, source, created_at) VALUES ('u1','fr','','meaning','fr-en',1,500,'import',?1)").bind(day(0)).run();
  assert.deepEqual(await digest(db, "u1", "fr"), []);
  assert.equal((await digest(db, "u1", "es")).length, 1);
});

test("the digest keeps only the latest 30 days of each verb and tier", async () => {
  const db = createTestDb();
  for (let i = 0; i < 35; i++) await answer(db, {}, day(i));
  await answer(db, { dir: "en-fr" }, day(0)); // another tier has its own 30
  const rows = await digest(db, "u1", "fr");
  const typed = rows.filter(r => r.tier === "typed-fr-en");
  assert.equal(typed.length, 30);
  assert.equal(typed[0].day, "2026-12-07"); // days 5..34 are the latest 30
  assert.equal(rows.filter(r => r.tier === "typed-en-fr").length, 1);
});

test("claims: dated by the caller, the first date wins, undo deletes, other users are separate", async () => {
  const db = createTestDb();
  assert.deepEqual(await setClaim(db, user, "fr", "aller", "2026-12-02", day(0)), { verb: "aller", day: "2026-12-02" });
  assert.deepEqual(await setClaim(db, user, "fr", "aller", "2026-12-09", day(7)), { verb: "aller", day: "2026-12-02" });
  await setClaim(db, other, "fr", "aller", "2026-12-05", day(3));
  assert.deepEqual(await listClaims(db, "u1", "fr"), [{ verb: "aller", day: "2026-12-02" }]);
  assert.deepEqual(await listClaims(db, "u1", "es"), []);
  await deleteClaim(db, "u1", "fr", "aller");
  assert.deepEqual(await listClaims(db, "u1", "fr"), []);
  assert.equal((await listClaims(db, "u2", "fr")).length, 1);
});

const row = (over = {}) => ({ verb: "aller", tier: "typed-en-fr", day: "2026-11-20", right: true, wrong: false, ...over });

test("imported history joins the digest and merges with real answers on the same verb, tier and day", async () => {
  const db = createTestDb();
  assert.deepEqual(await importHistory(db, user, "fr", { rows: [row(), row({ verb: "voir", tier: "choice", right: false, wrong: true })] }, day(0)), { rows: 2, claims: 0 });
  await answer(db, { dir: "en-fr", correct: false }, Date.parse("2026-11-20T09:00:00Z") / 1000); // same verb, tier and day as the first row
  const rows = await digest(db, "u1", "fr");
  assert.deepEqual(rows, [
    { verb: "aller", tier: "typed-en-fr", day: "2026-11-20", right: true, wrong: true },
    { verb: "voir", tier: "choice", day: "2026-11-20", right: false, wrong: true },
  ]);
  assert.deepEqual(await digest(db, "u2", "fr"), []);
  assert.deepEqual(await digest(db, "u1", "es"), []);
});

test("history can be imported once per language; an empty import stores nothing", async () => {
  const db = createTestDb();
  assert.deepEqual(await importHistory(db, user, "fr", { rows: [] }, day(0)), { rows: 0, claims: 0 });
  await importHistory(db, user, "fr", { rows: [row()] }, day(0));
  await assert.rejects(importHistory(db, user, "fr", { rows: [row({ verb: "voir" })] }, day(1)), AlreadyImportedError);
  assert.equal((await importHistory(db, user, "es", { rows: [row()] }, day(1))).rows, 1); // another language is fine
  assert.equal((await importHistory(db, other, "fr", { rows: [row()] }, day(1))).rows, 1); // so is another player
  assert.equal((await digest(db, "u1", "fr")).length, 1);
});

test("importing writes no answers: points and the log are untouched", async () => {
  const db = createTestDb();
  await importHistory(db, user, "fr", { rows: [row()], claims: [{ verb: "voir", day: "2026-11-01" }] }, day(0));
  assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM answers").first()).n, 0);
  assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM scores").first()).n, 0);
});

test("imported claims keep their dates, and a claim the account already has keeps its own", async () => {
  const db = createTestDb();
  await setClaim(db, user, "fr", "aller", "2026-12-02", day(0));
  const stored = await importHistory(db, user, "fr", { rows: [], claims: [{ verb: "aller", day: "2026-10-01" }, { verb: "voir", day: "2026-11-01" }] }, day(1));
  assert.deepEqual(stored, { rows: 0, claims: 2 });
  assert.deepEqual(await listClaims(db, "u1", "fr"), [{ verb: "aller", day: "2026-12-02" }, { verb: "voir", day: "2026-11-01" }]);
});
