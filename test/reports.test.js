// Reports of wrongly marked answers: validation, the real SQL, and the handler's limits.

import test from "node:test";
import assert from "node:assert/strict";
import { addReport, countReportsToday } from "../src/db/reports.js";
import { MAX_REPORTS_PER_DAY } from "../src/config.js";
import { HttpError } from "../src/http.js";
import { create } from "../src/routes/reports.js";
import { parseReportBody } from "../src/validate.js";
import { createTestDb } from "../test-helpers/d1.js";

const user = { sub: "u1", name: "Rob", picture: null };
const NOW = Date.parse("2026-12-02T12:00:00Z") / 1000;
const meaning = { deck: "verbs", item: "aller", mode: "meaning", dir: "fr-en", tense: null, person: null, typed: "travel" };
const conj = { deck: "verbs", item: "être", mode: "conj", dir: null, tense: "present", person: 1, typed: "tu es là" };

const status = fn => {
  try {
    fn();
  } catch (e) {
    assert.ok(e instanceof HttpError);
    return e.status;
  }
  assert.fail("expected an HttpError");
};

test("a meaning report and a conjugation report are accepted and cleaned", () => {
  assert.deepEqual(parseReportBody({ verb: "aller", mode: "meaning", dir: "fr-en", typed: "  Travel " }), meaning);
  assert.deepEqual(parseReportBody({ verb: "être", mode: "conj", tense: "present", person: 1, typed: "Tu  es   là" }), conj);
  assert.equal(parseReportBody({ ...meaning, typed: "it’s" }).typed, "it's"); // curly apostrophe straightened
});

test("bad report bodies are rejected", () => {
  const bad = body => assert.equal(status(() => parseReportBody(body)), 400, JSON.stringify(body));
  bad(null);
  bad([]);
  bad({ ...meaning, item: undefined });
  bad({ ...meaning, item: "x;y" });
  bad({ ...meaning, mode: "quiz" });
  bad({ ...meaning, typed: undefined });
  bad({ ...meaning, typed: "   " });
  bad({ ...meaning, typed: "x".repeat(101) });
  bad({ ...meaning, typed: "bad\u0000text" });
  bad({ ...meaning, dir: undefined }); // meaning needs a direction
  bad({ ...meaning, dir: "up" });
  bad({ ...meaning, tense: "present" }); // tense is for conjugation only
  bad({ ...meaning, person: 0 });
  bad({ ...conj, tense: undefined });
  bad({ ...conj, person: undefined });
  bad({ ...conj, person: 6 });
  bad({ ...conj, person: 1.5 });
  bad({ ...conj, person: "1" });
  bad({ ...conj, dir: "fr-en" });
  assert.equal(parseReportBody({ ...meaning, typed: "x".repeat(100) }).typed.length, 100); // the limit itself is fine
});

test("a report is stored, and the same report again changes nothing", async () => {
  const db = createTestDb();
  assert.equal(await addReport(db, user, "fr", meaning, NOW), true);
  assert.equal(await addReport(db, user, "fr", meaning, NOW + 5), false);
  assert.equal(await addReport(db, user, "fr", conj, NOW + 6), true);
  assert.equal(await addReport(db, user, "fr", conj, NOW + 7), false); // NULL dir does not defeat the uniqueness
  const rows = (await db.prepare("SELECT * FROM answer_reports ORDER BY id").all()).results;
  assert.equal(rows.length, 2);
  assert.deepEqual([rows[0].user_sub, rows[0].lang, rows[0].verb, rows[0].dir, rows[0].tense, rows[0].person, rows[0].typed, rows[0].status, rows[0].created_at],
    ["u1", "fr", "aller", "fr-en", null, null, "travel", "new", NOW]);
  assert.deepEqual([rows[1].dir, rows[1].tense, rows[1].person], [null, "present", 1]);
});

test("the same answer for a different card, language or person is a different report", async () => {
  const db = createTestDb();
  await addReport(db, user, "fr", conj, NOW);
  assert.equal(await addReport(db, user, "fr", { ...conj, person: 2 }, NOW), true);
  assert.equal(await addReport(db, user, "fr", { ...conj, tense: "imparfait" }, NOW), true);
  assert.equal(await addReport(db, user, "it", conj, NOW), true);
  assert.equal(await addReport(db, user, "fr", { ...meaning, typed: "go away" }, NOW), true);
  assert.equal(await addReport(db, { ...user, sub: "u2" }, "fr", conj, NOW), true); // another player may say the same
  assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM answer_reports").first()).n, 6);
});

test("reporting creates the user's row, and the table refuses nonsense", async () => {
  const db = createTestDb();
  await addReport(db, user, "fr", meaning, NOW);
  assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM users WHERE sub = 'u1'").first()).n, 1);
  const bad = sql => assert.throws(() => db.sqlite.exec(sql), /constraint/i, sql);
  bad("UPDATE answer_reports SET status = 'maybe'");
  bad("UPDATE answer_reports SET mode = 'quiz'");
  bad("UPDATE answer_reports SET person = 6");
  bad("UPDATE answer_reports SET user_sub = 'nobody'");
});

test("reports are counted per player for today only", async () => {
  const db = createTestDb();
  await addReport(db, user, "fr", meaning, NOW);
  await addReport(db, user, "fr", { ...meaning, typed: "b" }, NOW);
  await addReport(db, user, "fr", { ...meaning, typed: "c" }, NOW - 86400); // yesterday
  await addReport(db, { ...user, sub: "u2" }, "fr", meaning, NOW);
  assert.equal(await countReportsToday(db, "u1", NOW), 2);
  assert.equal(await countReportsToday(db, "u2", NOW), 1);
  assert.equal(await countReportsToday(db, "nobody", NOW), 0);
});

// The handler itself, with a real request and the real database.
const send = (db, body, lang = "fr") =>
  create({
    request: new Request("https://api.test/", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
    env: { DB: db },
    params: { lang },
    user,
  });

test("the endpoint answers { ok: true } for a new report and for a repeat", async () => {
  const db = createTestDb();
  const body = { verb: "aller", mode: "meaning", dir: "fr-en", typed: "travel" };
  for (let i = 0; i < 2; i++) {
    const res = await send(db, body);
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { ok: true });
  }
  assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM answer_reports").first()).n, 1);
});

test("the endpoint refuses an unknown language and bad input, storing nothing", async () => {
  const db = createTestDb();
  await assert.rejects(send(db, { verb: "aller", mode: "meaning", dir: "fr-en", typed: "x" }, "xx"), e => e.status === 404);
  await assert.rejects(send(db, { verb: "aller", mode: "meaning", typed: "x" }), e => e.status === 400);
  assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM answer_reports").first()).n, 0);
});

test(`the ${MAX_REPORTS_PER_DAY + 1}th new report in a day is refused (429)`, async () => {
  const db = createTestDb();
  const reportNumber = i => ({ verb: "aller", mode: "meaning", dir: "fr-en", typed: `answer ${i}` });
  for (let i = 0; i < MAX_REPORTS_PER_DAY; i++) assert.equal((await send(db, reportNumber(i))).status, 200);
  await assert.rejects(send(db, reportNumber(MAX_REPORTS_PER_DAY)), e => e.status === 429);
  assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM answer_reports").first()).n, MAX_REPORTS_PER_DAY);
});

test("the same card reported in two decks is two reports", async () => {
  const db = createTestDb();
  assert.equal(await addReport(db, user, "es", { ...meaning, item: "echar" }, NOW), true);
  assert.equal(await addReport(db, user, "es", { ...meaning, item: "echar", deck: "phrases" }, NOW), true);
  assert.equal(await addReport(db, user, "es", { ...meaning, item: "echar", deck: "phrases" }, NOW), false, "but not twice in one deck");
});
