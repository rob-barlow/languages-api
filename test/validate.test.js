// Run with: npm test   (Node's built-in test runner, no extra dependencies)

import test from "node:test";
import assert from "node:assert/strict";
import { parseLang, parseVerb, parsePile, parseImportBody, parseAnswerBody } from "../src/validate.js";
import { HttpError } from "../src/http.js";

const status = fn => {
  try {
    fn();
  } catch (e) {
    assert.ok(e instanceof HttpError);
    return e.status;
  }
  assert.fail("expected an HttpError");
};

test("languages: known ones pass, unknown ones are 404", () => {
  assert.equal(parseLang("fr"), "fr");
  assert.equal(status(() => parseLang("de")), 404);
});

test("verbs: accents, apostrophes and encoded input are accepted", () => {
  assert.equal(parseVerb("%C3%AAtre"), "être");
  assert.equal(parseVerb("s'asseoir"), "s'asseoir");
  assert.equal(parseVerb("se%20lever"), "se lever");
});

test("verbs: junk is rejected", () => {
  assert.equal(status(() => parseVerb("")), 400);
  assert.equal(status(() => parseVerb("a".repeat(65))), 400);
  assert.equal(status(() => parseVerb("drop%20table;")), 400);
  assert.equal(status(() => parseVerb("a%2Fb")), 400);
  assert.equal(status(() => parseVerb("%E0%A4%A")), 400); // broken percent-encoding
});

test("piles: only the three known values", () => {
  assert.equal(parsePile("always"), "always");
  assert.equal(status(() => parsePile("never")), 400);
  assert.equal(status(() => parsePile(undefined)), 400);
});

test("import body: converts to [verb, pile] pairs and validates every entry", () => {
  assert.deepEqual(parseImportBody({ piles: { être: "always", avoir: "dont" } }), [
    ["être", "always"],
    ["avoir", "dont"],
  ]);
  assert.equal(status(() => parseImportBody({})), 400);
  assert.equal(status(() => parseImportBody({ piles: [] })), 400);
  assert.equal(status(() => parseImportBody({ piles: { être: "nope" } })), 400);
  assert.equal(status(() => parseImportBody({ piles: { "bad;verb": "dont" } })), 400);
});

test("answers: meaning needs a direction, conjugation needs a tense", () => {
  assert.deepEqual(parseAnswerBody({ verb: "être", mode: "meaning", dir: "en-fr", correct: true }),
    { verb: "être", mode: "meaning", dir: "en-fr", tense: null, correct: true });
  assert.deepEqual(parseAnswerBody({ verb: "ser", mode: "conj", tense: "preterito", correct: false }),
    { verb: "ser", mode: "conj", dir: null, tense: "preterito", correct: false });
});

test("answers: bad bodies are rejected", () => {
  const bad = body => assert.equal(status(() => parseAnswerBody(body)), 400);
  bad(null);
  bad([]);
  bad({ mode: "meaning", dir: "fr-en", correct: true }); // no verb
  bad({ verb: "x;y", mode: "meaning", dir: "fr-en", correct: true });
  bad({ verb: "être", mode: "quiz", dir: "fr-en", correct: true });
  bad({ verb: "être", mode: "meaning", correct: true }); // no dir
  bad({ verb: "être", mode: "meaning", dir: "up", correct: true });
  bad({ verb: "être", mode: "meaning", dir: "fr-en", tense: "presente", correct: true }); // tense not allowed
  bad({ verb: "être", mode: "conj", correct: true }); // no tense
  bad({ verb: "être", mode: "conj", tense: "Not A Tense!", correct: true });
  bad({ verb: "être", mode: "conj", tense: "presente", dir: "fr-en", correct: true }); // dir not allowed
  bad({ verb: "être", mode: "meaning", dir: "fr-en", correct: "yes" }); // must be a boolean
  bad({ verb: "être", mode: "meaning", dir: "fr-en", correct: 1 });
});
