// What a migration does to the rows that already exist. The other tests run every migration on an empty database;
// these put rows in the older schema first.

import test from "node:test";
import assert from "node:assert/strict";
import { createTestDb, readMigration } from "../test-helpers/d1.js";

test("0010_decks: every existing row becomes a verbs row, and nothing is lost", () => {
  const db = createTestDb({ before: "0010_decks.sql" });
  const { sqlite } = db;
  sqlite.exec(`
    INSERT INTO users (sub, name, picture, created_at) VALUES ('u1', 'Rob', NULL, 1);
    INSERT INTO answers (user_sub, lang, verb, mode, dir, correct, points, created_at) VALUES ('u1', 'fr', 'aller', 'meaning', 'fr-en', 1, 100, 1000);
    INSERT INTO answer_reports (user_sub, lang, verb, mode, dir, typed, created_at) VALUES ('u1', 'fr', 'aller', 'meaning', 'fr-en', 'go', 1000);
    INSERT INTO claims (user_sub, lang, verb, day, created_at) VALUES ('u1', 'fr', 'être', '2026-12-01', 1000);
    INSERT INTO history_import (user_sub, lang, verb, tier, day, got_right, got_wrong) VALUES ('u1', 'fr', 'aller', 'typed-fr-en', '2026-12-01', 1, 0);
  `);

  sqlite.exec(readMigration("0010_decks.sql"));

  for (const table of ["answers", "answer_reports", "claims", "history_import"]) {
    const rows = sqlite.prepare(`SELECT deck, verb FROM ${table}`).all();
    assert.equal(rows.length, 1, `${table} keeps its row`);
    assert.equal(rows[0].deck, "verbs", `${table} row is a verbs row`);
  }
  assert.deepEqual({ ...sqlite.prepare("SELECT day, created_at FROM claims").get() }, { day: "2026-12-01", created_at: 1000 });
  assert.deepEqual({ ...sqlite.prepare("SELECT tier, got_right, got_wrong FROM history_import").get() }, { tier: "typed-fr-en", got_right: 1, got_wrong: 0 });
});

test("0010_decks: the same key in two decks is two claims, and two reports", () => {
  const { sqlite } = createTestDb();
  sqlite.exec("INSERT INTO users (sub, name, picture, created_at) VALUES ('u1', 'Rob', NULL, 1)");
  const claim = deck => sqlite.prepare("INSERT INTO claims (user_sub, lang, deck, verb, day, created_at) VALUES ('u1', 'es', ?, 'echar', '2026-12-01', 1)").run(deck);
  claim("verbs");
  claim("phrases");
  assert.throws(() => claim("phrases"), /UNIQUE/, "but not twice in one deck");

  const report = deck => sqlite.prepare("INSERT INTO answer_reports (user_sub, lang, deck, verb, mode, dir, typed, created_at) VALUES ('u1', 'es', ?, 'echar', 'meaning', 'fr-en', 'x', 1)").run(deck);
  report("verbs");
  report("phrases");
  assert.throws(() => report("verbs"), /UNIQUE/);
});
