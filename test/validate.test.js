// Run with: npm test   (Node's built-in test runner, no extra dependencies)

import test from "node:test";
import assert from "node:assert/strict";
import { parseLang, parseVerb, parsePile, parseImportBody, parseAnswerBody, parseBoardQuery, parseProfileBody, parseImportPoints, displayNameProblems } from "../src/validate.js";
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
  assert.equal(parseLang("hi"), "hi");
  assert.equal(status(() => parseLang("de")), 404);
});

test("verbs: accents, apostrophes and encoded input are accepted", () => {
  assert.equal(parseVerb("%C3%AAtre"), "être");
  assert.equal(parseVerb("s'asseoir"), "s'asseoir");
  assert.equal(parseVerb("se%20lever"), "se lever");
  assert.equal(parseVerb(encodeURIComponent("पढ़ना")), "पढ़ना"); // Devanagari, with its combining marks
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
    { verb: "être", mode: "meaning", dir: "en-fr", tense: null, format: "typed", correct: true });
  assert.deepEqual(parseAnswerBody({ verb: "ser", mode: "conj", tense: "preterito", correct: false }),
    { verb: "ser", mode: "conj", dir: null, tense: "preterito", format: "typed", correct: false });
});

test("answers: format is typed by default, or choice for a meaning question", () => {
  assert.equal(parseAnswerBody({ verb: "être", mode: "meaning", dir: "fr-en", format: "choice", correct: true }).format, "choice");
  assert.equal(parseAnswerBody({ verb: "être", mode: "meaning", dir: "fr-en", format: "typed", correct: true }).format, "typed");
  const bad = body => assert.equal(status(() => parseAnswerBody(body)), 400);
  bad({ verb: "être", mode: "meaning", dir: "fr-en", format: "tick", correct: true });
  bad({ verb: "être", mode: "meaning", dir: "fr-en", format: null, correct: true });
  bad({ verb: "être", mode: "conj", tense: "presente", format: "choice", correct: true }); // conjugation is always typed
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

test("board query: defaults to all languages, all time; rejects unknown values", () => {
  const q = s => parseBoardQuery(new URLSearchParams(s));
  assert.deepEqual(q(""), { lang: "all", period: "all" });
  assert.deepEqual(q("lang=es&period=week"), { lang: "es", period: "week" });
  assert.equal(status(() => q("lang=de")), 404);
  assert.equal(status(() => q("period=month")), 400);
});

test("profile: names are trimmed and limited to 2-20 safe characters", () => {
  assert.deepEqual(parseProfileBody({ displayName: "  Rob B  ", public: true }), { displayName: "Rob B", public: true });
  assert.equal(parseProfileBody({ displayName: "José_2-0", public: false }).displayName, "José_2-0");
  const bad = body => assert.equal(status(() => parseProfileBody(body)), 400);
  bad({ displayName: "R", public: true });
  bad({ displayName: "x".repeat(21), public: true });
  bad({ displayName: "Rob  B", public: true }); // double space
  bad({ displayName: "<b>hi</b>", public: true });
  bad({ displayName: "Rob", public: "yes" });
  bad({ public: true });
  bad(null);
});

test("import points: a whole number from 0 to 5,000,000", () => {
  assert.equal(parseImportPoints({ points: 1234 }), 1234);
  assert.equal(parseImportPoints({ points: 0 }), 0);
  for (const points of [-1, 1.5, "100", null, 5000001]) assert.equal(status(() => parseImportPoints({ points })), 400);
  assert.equal(status(() => parseImportPoints(undefined)), 400);
});

test("display name problems: each one gets its own plain message, and several can be reported together", () => {
  assert.deepEqual(displayNameProblems("Rob_B-2"), []);
  assert.deepEqual(displayNameProblems(""), ["Display name is required."]);
  assert.deepEqual(displayNameProblems("R"), ["Display name must be between 2 and 20 characters (yours is 1)."]);
  assert.deepEqual(displayNameProblems("x".repeat(21)), ["Display name must be between 2 and 20 characters (yours is 21)."]);
  assert.deepEqual(displayNameProblems("Rob!"), ["Display name can't contain !. The only special characters allowed are underscores (_) and dashes (-)."]);
  assert.deepEqual(displayNameProblems("Rob  B"), ["Display name can't have two spaces in a row."]);
  // too long AND a special character: both are reported, bad characters listed once each
  const both = displayNameProblems("<b>" + "x".repeat(20) + "<");
  assert.equal(both.length, 2);
  assert.match(both[0], /between 2 and 20/);
  assert.match(both[1], /can't contain < >/);
});

test("profile: the error carries every problem, not just the first", () => {
  try {
    parseProfileBody({ displayName: "a@", public: true }); // only 2 chars long, so just the character problem
    assert.fail("expected an HttpError");
  } catch (e) {
    assert.ok(e instanceof HttpError);
    assert.equal(e.status, 400);
    assert.deepEqual(e.errors, ["Display name can't contain @. The only special characters allowed are underscores (_) and dashes (-)."]);
    assert.equal(e.message, e.errors.join(" "));
  }
});
