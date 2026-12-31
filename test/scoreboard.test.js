// Scoreboard, profiles, imports and the rebuild script, run against the real migrations (in-memory SQLite).

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { getScore, recordAnswer, recordImport, AlreadyImportedError } from "../src/db/answers.js";
import { getProfile, saveProfile, NameTakenError } from "../src/db/profiles.js";
import { buildBoard } from "../src/routes/scoreboard.js";
import { weekStart } from "../src/points.js";
import { createTestDb } from "../test-helpers/d1.js";

const NOW = Date.parse("2026-12-02T12:00:00Z") / 1000; // a Wednesday
const meaning = { deck: "verbs", item: "être", mode: "meaning", dir: "fr-en", tense: null, correct: true };
const person = (sub, name = sub) => ({ sub, name: `${name}@private.example`, picture: null });

// A player who has earned `points` in `lang` and chosen a public name.
async function player(db, sub, displayName, lang, points, { isPublic = true, at = NOW } = {}) {
  if (points > 0) await recordAnswer(db, person(sub), lang, meaning, points, at);
  if (displayName) await saveProfile(db, person(sub), { displayName, public: isPublic }, at);
}
const query = (lang = "all", period = "all") => ({ lang, period });

test("the board ranks listed players by points, best first", async () => {
  const db = createTestDb();
  await player(db, "a", "Ann", "fr", 300);
  await player(db, "b", "Bob", "fr", 500);
  await player(db, "c", "Cat", "fr", 100);
  const { entries } = await buildBoard({ db, query: query("fr"), user: null, now: NOW });
  assert.deepEqual(entries.map(e => [e.rank, e.name, e.points]), [[1, "Bob", 500], [2, "Ann", 300], [3, "Cat", 100]]);
});

test("players who have not opted in, or hid themselves, are not shown, and no private fields leak", async () => {
  const db = createTestDb();
  await player(db, "a", "Ann", "fr", 300);
  await player(db, "b", null, "fr", 900); // never chose a name
  await player(db, "c", "Cat", "fr", 800, { isPublic: false }); // chose one but is hidden
  const board = await buildBoard({ db, query: query("fr"), user: null, now: NOW });
  assert.deepEqual(board.entries.map(e => e.name), ["Ann"]);
  assert.equal(board.you, null);
  const text = JSON.stringify(board);
  assert.ok(!text.includes("private.example") && !text.includes('"sub"'), text);
});

test("ties share a rank and are ordered by name", async () => {
  const db = createTestDb();
  await player(db, "a", "Zed", "fr", 200);
  await player(db, "b", "amy", "fr", 200);
  await player(db, "c", "Cat", "fr", 100);
  const { entries } = await buildBoard({ db, query: query("fr"), user: null, now: NOW });
  assert.deepEqual(entries.map(e => [e.rank, e.name]), [[1, "amy"], [1, "Zed"], [3, "Cat"]]);
});

test("each language has its own board, and 'all' adds them up", async () => {
  const db = createTestDb();
  await player(db, "a", "Ann", "fr", 300);
  await recordAnswer(db, person("a"), "es", meaning, 400, NOW);
  await player(db, "b", "Bob", "es", 500);
  const names = async lang => (await buildBoard({ db, query: query(lang), user: null, now: NOW })).entries.map(e => [e.name, e.points]);
  assert.deepEqual(await names("fr"), [["Ann", 300]]);
  assert.deepEqual(await names("es"), [["Bob", 500], ["Ann", 400]]);
  assert.deepEqual(await names("all"), [["Ann", 700], ["Bob", 500]]);
});

test("the weekly board counts only this week, and ignores imports", async () => {
  const db = createTestDb();
  const lastWeek = weekStart(NOW) - 3 * 86400;
  await player(db, "a", "Ann", "fr", 900, { at: lastWeek }); // all earned last week
  await player(db, "b", "Bob", "fr", 100);
  await recordImport(db, person("b"), "fr", 5000, NOW); // all-time only
  const week = await buildBoard({ db, query: query("fr", "week"), user: null, now: NOW });
  assert.deepEqual(week.entries.map(e => [e.name, e.points]), [["Bob", 100]]);
  const all = await buildBoard({ db, query: query("fr", "all"), user: null, now: NOW });
  assert.deepEqual(all.entries.map(e => [e.name, e.points]), [["Bob", 5100], ["Ann", 900]]);
});

test("the board is limited to 50 players, but you still see your own rank", async () => {
  const db = createTestDb();
  for (let i = 1; i <= 55; i++) await player(db, `p${i}`, `Player ${i}`, "fr", i * 100);
  const board = await buildBoard({ db, query: query("fr"), user: person("p1"), now: NOW });
  assert.equal(board.entries.length, 50);
  assert.equal(board.entries[0].points, 5500);
  assert.ok(!board.entries.some(e => e.you));
  assert.deepEqual(board.you, { points: 100, listed: true, rank: 55 });
});

test("'you' is flagged, and an unlisted player sees their points but no rank", async () => {
  const db = createTestDb();
  await player(db, "a", "Ann", "fr", 300);
  await player(db, "b", null, "fr", 100);
  const asAnn = await buildBoard({ db, query: query("fr"), user: person("a"), now: NOW });
  assert.deepEqual(asAnn.entries.map(e => e.you), [true]);
  assert.deepEqual(asAnn.you, { points: 300, listed: true, rank: 1 });
  const asB = await buildBoard({ db, query: query("fr"), user: person("b"), now: NOW });
  assert.deepEqual(asB.you, { points: 100, listed: false, rank: null });
});

test("profiles: save, read back, change, and display names are unique ignoring case", async () => {
  const db = createTestDb();
  assert.deepEqual(await getProfile(db, "a"), { displayName: null, public: false });
  await saveProfile(db, person("a"), { displayName: "Ann", public: true }, NOW);
  assert.deepEqual(await getProfile(db, "a"), { displayName: "Ann", public: true });
  await saveProfile(db, person("a"), { displayName: "Annie", public: false }, NOW + 1);
  assert.deepEqual(await getProfile(db, "a"), { displayName: "Annie", public: false });
  await assert.rejects(saveProfile(db, person("b"), { displayName: "ANNIE", public: true }, NOW), NameTakenError);
  await saveProfile(db, person("a"), { displayName: "annie", public: true }, NOW + 2); // your own name, new case: fine
});

test("import: adds to the all-time total, never the week, and only once per language", async () => {
  const db = createTestDb();
  await recordAnswer(db, person("a"), "fr", meaning, 100, NOW);
  assert.equal(await recordImport(db, person("a"), "fr", 4000, NOW), 4100);
  assert.deepEqual(await getScore(db, "a", "fr", NOW), { total: 4100, week: 100 });
  await assert.rejects(recordImport(db, person("a"), "fr", 10, NOW), AlreadyImportedError);
  assert.equal(await recordImport(db, person("a"), "es", 50, NOW), 50); // another language is a separate import
  assert.deepEqual(await getScore(db, "a", "fr", NOW), { total: 4100, week: 100 }); // the failed import changed nothing
});

test("rebuild-scores.sql reproduces the totals kept answer by answer", async () => {
  const db = createTestDb();
  const nowSeconds = Math.floor(Date.now() / 1000);
  const lastWeek = weekStart(nowSeconds) - 86400;
  await recordAnswer(db, person("a"), "fr", meaning, 100, lastWeek); // an earlier week: counts for the total only
  await player(db, "a", "Ann", "fr", 100, { at: nowSeconds });
  await recordAnswer(db, person("a"), "fr", { ...meaning, dir: "en-fr" }, 150, nowSeconds);
  await recordAnswer(db, person("a"), "fr", { ...meaning, correct: false }, 0, nowSeconds);
  await recordImport(db, person("a"), "fr", 777, nowSeconds);
  await player(db, "b", "Bob", "es", 100, { at: nowSeconds });
  await recordAnswer(db, person("c"), "it", { ...meaning, correct: false }, 0, nowSeconds); // no points: no scores row

  const snapshot = () =>
    db.sqlite.prepare("SELECT user_sub, lang, total, week_start, week_points FROM scores ORDER BY user_sub, lang").all().map(r => ({ ...r }));
  const before = snapshot();
  assert.equal(before.length, 2);

  db.sqlite.exec("UPDATE scores SET total = 1, week_points = 1"); // corrupt it
  db.sqlite.exec(fs.readFileSync(fileURLToPath(new URL("../scripts/rebuild-scores.sql", import.meta.url)), "utf8"));
  assert.deepEqual(snapshot(), before);
});
