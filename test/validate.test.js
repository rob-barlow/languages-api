// Run with: npm test   (Node's built-in test runner, no extra dependencies)

import test from "node:test";
import assert from "node:assert/strict";
import { parseLang, parseItem, parseDeck, requireDeck, parseAnswerBody, parseReportBody, parseBoardQuery, parseProfileBody, parseImportPoints, displayNameProblems, parseHistoryImport } from "../src/validate.js";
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

test("items: accents, apostrophes and encoded input are accepted", () => {
  assert.equal(parseItem("%C3%AAtre"), "être");
  assert.equal(parseItem("s'asseoir"), "s'asseoir");
  assert.equal(parseItem("se%20lever"), "se lever");
  assert.equal(parseItem(encodeURIComponent("पढ़ना")), "पढ़ना"); // Devanagari, with its combining marks
});

test("items: junk is rejected", () => {
  assert.equal(status(() => parseItem("")), 400);
  assert.equal(status(() => parseItem("a".repeat(65))), 400);
  assert.equal(status(() => parseItem("drop%20table;")), 400);
  assert.equal(status(() => parseItem("a%2Fb")), 400);
  assert.equal(status(() => parseItem("%E0%A4%A")), 400); // broken percent-encoding
});

test("answers: meaning needs a direction, conjugation needs a tense", () => {
  assert.deepEqual(parseAnswerBody({ verb: "être", mode: "meaning", dir: "en-fr", correct: true }),
    { deck: "verbs", item: "être", mode: "meaning", dir: "en-fr", tense: null, format: "typed", correct: true, correction: false });
  assert.deepEqual(parseAnswerBody({ verb: "ser", mode: "conj", tense: "preterito", correct: false }),
    { deck: "verbs", item: "ser", mode: "conj", dir: null, tense: "preterito", format: "typed", correct: false, correction: false });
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

test("answers: correction marks 'Count as correct', and only with a correct answer", () => {
  const ok = parseAnswerBody({ verb: "être", mode: "meaning", dir: "fr-en", correct: true, correction: true });
  assert.equal(ok.correction, true);
  const bad = body => assert.equal(status(() => parseAnswerBody(body)), 400);
  bad({ verb: "être", mode: "meaning", dir: "fr-en", correct: false, correction: true });
  bad({ verb: "être", mode: "meaning", dir: "fr-en", correct: true, correction: "yes" });
});

test("history import: rows are checked, and merged when they share a verb, tier and day", () => {
  const row = { item: "être", tier: "typed-en-fr", day: "2026-12-01", right: true, wrong: false };
  assert.deepEqual(parseHistoryImport({ rows: [row] }, "2026-12-14"), { deck: "verbs", rows: [row], claims: [] });
  assert.deepEqual(parseHistoryImport({ rows: [row, { ...row, right: false, wrong: true }] }, "2026-12-14").rows, [{ ...row, wrong: true }]);
  assert.deepEqual(parseHistoryImport({ rows: [] }, "2026-12-14"), { deck: "verbs", rows: [], claims: [] });

  const bad = (rows, code = 400) => assert.equal(status(() => parseHistoryImport({ rows }, "2026-12-14")), code);
  bad([{ ...row, tier: "speech" }]);
  bad([{ ...row, day: "2026-12-15" }]); // in the future
  bad([{ ...row, day: "2019-12-31" }]); // before the feature could have existed
  bad([{ ...row, day: "2026-02-31" }]); // not a real day
  bad([{ ...row, day: "1 Dec" }]);
  bad([{ ...row, right: false, wrong: false }]);
  bad([{ ...row, right: 1 }]);
  bad([{ ...row, item: "bad;item" }]);
  bad(["x"]);
  assert.equal(status(() => parseHistoryImport({}, "2026-12-14")), 400);
  assert.equal(status(() => parseHistoryImport({ rows: Array.from({ length: 3001 }, () => row) }, "2026-12-14")), 413);
});

test("history import: claims need a verb and a real day, and the earliest date per verb wins", () => {
  const ok = parseHistoryImport({ rows: [], claims: [{ verb: "être", day: "2026-12-05" }, { verb: "être", day: "2026-12-01" }, { verb: "avoir", day: "2026-12-14" }] }, "2026-12-14");
  assert.deepEqual(ok.claims, [{ item: "être", day: "2026-12-01" }, { item: "avoir", day: "2026-12-14" }]);
  const bad = claims => assert.equal(status(() => parseHistoryImport({ rows: [], claims }, "2026-12-14")), 400);
  bad("x");
  bad([{ verb: "être", day: "2026-12-15" }]);
  bad([{ verb: "bad;verb", day: "2026-12-01" }]);
  bad([{ day: "2026-12-01" }]);
  assert.equal(status(() => parseHistoryImport({ rows: [], claims: Array.from({ length: 1001 }, () => ({ verb: "être", day: "2026-12-01" })) }, "2026-12-14")), 413);
});

test("deck: a request that names none is about verbs; an unknown deck is refused", () => {
  assert.equal(parseDeck(undefined), "verbs");
  assert.equal(parseDeck(null), "verbs"); // a query string with no ?deck=
  assert.equal(parseDeck("phrases"), "phrases");
  assert.equal(status(() => parseDeck("pronouns")), 400);
  assert.equal(status(() => parseDeck(7)), 400);
});

test("a language only has the decks it was given, and only verbs are conjugated", () => {
  assert.doesNotThrow(() => requireDeck("fr", "verbs", "meaning"));
  assert.doesNotThrow(() => requireDeck("es", "verbs", "conj"));
  assert.doesNotThrow(() => requireDeck("fr", "phrases", "meaning"));
  assert.equal(status(() => requireDeck("fr", "phrases", "conj")), 400, "phrases have no conjugation questions");
  assert.equal(status(() => requireDeck("es", "phrases", "meaning")), 400, "Spanish has no phrases yet");
  assert.equal(status(() => requireDeck("hi", "verbs", "conj")), 400, "Hindi has no conjugation");
});

test("the item is `item`, or `verb` from a browser that is older than decks", () => {
  const answer = key => ({ mode: "meaning", dir: "fr-en", correct: true, ...key });
  assert.equal(parseAnswerBody(answer({ item: "a pesar de", deck: "phrases" })).item, "a pesar de");
  assert.equal(parseAnswerBody(answer({ verb: "être" })).item, "être");
  assert.equal(parseAnswerBody(answer({ item: "être", verb: "ignored" })).item, "être", "item wins");
  assert.equal(status(() => parseAnswerBody(answer({ item: "a, b" }))), 400, "a comma is not allowed in a key");
  assert.equal(status(() => parseAnswerBody(answer({ item: "être", deck: "pronouns" }))), 400);
});

test("reports carry the deck too", () => {
  const report = parseReportBody({ item: "dado que", deck: "phrases", mode: "meaning", dir: "fr-en", typed: "Given that" });
  assert.deepEqual(report, { deck: "phrases", item: "dado que", mode: "meaning", dir: "fr-en", tense: null, person: null, typed: "given that" });
  assert.equal(parseReportBody({ verb: "aller", mode: "meaning", dir: "fr-en", typed: "go" }).deck, "verbs");
});

test("history import: the deck is named once for the whole upload", () => {
  const row = { item: "dado que", tier: "choice", day: "2026-12-01", right: true, wrong: false };
  assert.equal(parseHistoryImport({ deck: "phrases", rows: [row] }, "2026-12-14").deck, "phrases");
  assert.equal(parseHistoryImport({ rows: [{ verb: "être", tier: "choice", day: "2026-12-01", right: true, wrong: false }] }, "2026-12-14").rows[0].item, "être");
  assert.equal(status(() => parseHistoryImport({ deck: "pronouns", rows: [row] }, "2026-12-14")), 400);
});
