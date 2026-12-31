// The history handlers with real requests and the real database: which deck a request means, what comes back, and
// that a language only answers for the decks it has.

import test from "node:test";
import assert from "node:assert/strict";
import { claim, get, importLocal, unclaim } from "../src/routes/history.js";
import { recordAnswer } from "../src/db/answers.js";
import { createTestDb } from "../test-helpers/d1.js";

const user = { sub: "u1", name: "Rob", picture: null };
const NOW = Math.floor(Date.now() / 1000);

const ctx = (db, { path = "/", params = { lang: "fr" }, method = "GET", body } = {}) => ({
  request: new Request(`https://api.test${path}`, { method, headers: { "Content-Type": "application/json" }, body: body && JSON.stringify(body) }),
  env: { DB: db },
  params,
  user,
});

test("a history request with no ?deck= is about verbs, and each item also comes back as `verb`", async () => {
  const db = createTestDb();
  await recordAnswer(db, user, "fr", { deck: "verbs", item: "aller", mode: "meaning", dir: "fr-en", tense: null, format: "typed", correct: true }, 0, NOW);
  const res = await get(ctx(db));
  const { digest } = await res.json();
  assert.equal(digest.length, 1);
  assert.deepEqual([digest[0].item, digest[0].verb], ["aller", "aller"]);
});

test("a claim without ?deck= is a verbs claim, and comes back as item and verb", async () => {
  const db = createTestDb();
  const res = await claim(ctx(db, { path: "/claims/%C3%AAtre", params: { lang: "fr", item: "%C3%AAtre" }, method: "PUT" }));
  const stored = await res.json();
  assert.deepEqual([stored.item, stored.verb], ["être", "être"]);
  assert.equal((await db.prepare("SELECT deck FROM claims").first()).deck, "verbs");

  await unclaim(ctx(db, { path: "/claims/%C3%AAtre", params: { lang: "fr", item: "%C3%AAtre" }, method: "DELETE" }));
  assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM claims").first()).n, 0);
});

test("an unknown deck, or a deck the language does not have, is refused and stores nothing", async () => {
  const db = createTestDb();
  for (const deck of ["pronouns", "nouns"]) { // French has no nouns yet, and "pronouns" is no deck (config.js LANG_DECKS)
    await assert.rejects(get(ctx(db, { path: `/history?deck=${deck}` })), e => e.status === 400, deck);
    await assert.rejects(claim(ctx(db, { path: `/claims/aller?deck=${deck}`, params: { lang: "fr", item: "aller" }, method: "PUT" })), e => e.status === 400, deck);
    await assert.rejects(
      importLocal(ctx(db, { method: "POST", body: { deck, rows: [{ item: "aller", tier: "choice", day: "2026-12-01", right: true, wrong: false }] } })),
      e => e.status === 400,
      deck,
    );
  }
  assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM claims").first()).n, 0);
  assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM history_import").first()).n, 0);
});

test("an import with no deck is a verbs import", async () => {
  const db = createTestDb();
  const row = { verb: "aller", tier: "choice", day: "2026-12-01", right: true, wrong: false }; // as an older browser sends it
  const res = await importLocal(ctx(db, { method: "POST", body: { rows: [row] } }));
  assert.deepEqual(await res.json(), { imported: 1, claims: 0 });
  assert.deepEqual({ ...(await db.prepare("SELECT deck, verb FROM history_import").first()) }, { deck: "verbs", verb: "aller" });
});
