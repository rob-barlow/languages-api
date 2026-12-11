// Invite codes, seating and the messages sent to browsers (src/game/lobby.js and messages.js). No sockets.

import test from "node:test";
import assert from "node:assert/strict";
import { GAME } from "../src/config.js";
import { bothReady, bothSeated, cleanCode, generateCode, join, readyOf, setReady, CODE_PATTERN } from "../src/game/lobby.js";
import * as messages from "../src/game/messages.js";
import { applyAnswer, buildCards, newMatch, startMatch, timeUp } from "../src/game/rules.js";
import { parseGameSettings, requireConjugation } from "../src/validate.js";

const fresh = () => ({
  lang: "fr",
  settings: { bands: [100, 300] },
  subs: ["host", null],
  names: ["Hana", null],
  match: newMatch(buildCards([100, 300])),
  expiresAt: 0,
  cleanupAt: null,
});

test("codes: six characters, no look-alikes, all from the alphabet", () => {
  for (let i = 0; i < 500; i++) {
    const code = generateCode();
    assert.match(code, CODE_PATTERN);
    assert.doesNotMatch(code, /[01ILO]/);
  }
});

test("codes: bytes of 248 or more are skipped so every character is equally likely", () => {
  const bytes = [255, 250, 248, 0, 1, 2, 3, 4, 5]; // the first three are skipped
  assert.equal(generateCode(() => bytes.shift()), "ABCDEF");
});

test("cleanCode accepts any letter case and stray spaces, and refuses anything else", () => {
  assert.equal(cleanCode("  ab3dkm "), "AB3DKM");
  for (const bad of ["", "ABCDE", "ABCDEFG", "ABCDE0", "ABCDEI", "ABC-EF", null, undefined, 123456]) assert.equal(cleanCode(bad), null, String(bad));
});

test("the host always gets seat 1, even when they come back", () => {
  assert.equal(join(fresh(), "host", "Hana").seat, 1);
  assert.equal(join(fresh(), "host", "Hana").claimed, undefined);
});

test("the first other person takes the guest seat; a third person is turned away", () => {
  const first = join(fresh(), "guest", "Gus");
  assert.deepEqual([first.seat, first.claimed], [2, true]);
  assert.deepEqual(first.state.subs, ["host", "guest"]);
  assert.deepEqual(first.state.names, ["Hana", "Gus"]);
  assert.ok(bothSeated(first.state));
  assert.equal(join(first.state, "third", null).error, "This match is full.");
});

test("the guest can come back to their seat, and a changed name is picked up", () => {
  const seated = join(fresh(), "guest", null).state;
  const back = join(seated, "guest", "Gus");
  assert.deepEqual([back.seat, back.claimed], [2, undefined]);
  assert.deepEqual(back.state.names, ["Hana", "Gus"]);
});

test("joining never changes the state it was given", () => {
  const state = fresh();
  const copy = structuredClone(state);
  join(state, "guest", "Gus");
  assert.deepEqual(state, copy);
});

test("names: Player 1 / Player 2 when none is shared, nothing for an empty guest seat", () => {
  assert.deepEqual(messages.displayNames(fresh()), ["Hana", null]);
  const seated = join(fresh(), "guest", null).state;
  assert.deepEqual(messages.displayNames(seated), ["Hana", "Player 2"]);
  assert.deepEqual(messages.displayNames({ ...seated, names: [null, null] }), ["Player 1", "Player 2"]);
});

test("hello while waiting is short: who you are, the settings and the names", () => {
  assert.deepEqual(messages.hello(fresh(), 1, 5), {
    type: "hello", you: 1, phase: "waiting", settings: { bands: [100, 300] }, names: ["Hana", null],
    ready: { you: false, them: false },
  });
});

test("ready: each player sets their own flag; both are needed, and both must have a seat", () => {
  assert.deepEqual(readyOf(fresh()), [false, false]); // also true of a match stored before ready-up existed
  const seated = join(fresh(), "guest", "Gus").state;
  const hostReady = setReady(seated, 1, true);
  assert.deepEqual(readyOf(hostReady), [true, false]);
  assert.equal(bothReady(hostReady), false);
  const both = setReady(hostReady, 2, true);
  assert.equal(bothReady(both), true);
  assert.equal(bothReady(setReady(both, 1, false)), false); // changing your mind
  assert.equal(bothReady({ ...fresh(), ready: [true, true] }), false); // nobody in the guest seat yet
  assert.deepEqual(readyOf(seated), [false, false]); // setReady left its input alone
});

test("ready messages are from each player's own point of view, and hello carries them", () => {
  const state = setReady(join(fresh(), "guest", "Gus").state, 2, true);
  assert.deepEqual(messages.ready(state, 1), { type: "ready", you: false, them: true });
  assert.deepEqual(messages.ready(state, 2), { type: "ready", you: true, them: false });
  assert.deepEqual(messages.hello(state, 1, 5).ready, { you: false, them: true });
});

test("hello during a match catches a reconnecting player up", () => {
  const state = join(fresh(), "guest", "Gus").state;
  const match = startMatch(state.match, 1000);
  const played = applyAnswer(match, 2, { n: 0, correct: true }, match.startAt).match;
  const hello = messages.hello({ ...state, match: played }, 2, 5000);
  assert.equal(hello.you, 2); // the seat, not a score
  assert.equal(hello.phase, "playing");
  assert.equal(hello.next, 1); // this player has answered one card
  assert.deepEqual(hello.scores, { you: 1, them: 0 });
  assert.equal(hello.serverNow, 5000);
  assert.equal(hello.startAt, 1000 + GAME.COUNTDOWN_MS);
  assert.equal(hello.endsAt, hello.startAt + 30000);
  assert.equal(hello.cards.length, 120);
  assert.equal("result" in hello, false);
  assert.equal(messages.hello({ ...state, match: played }, 1, 5000).next, 0); // the other player is on card 0
});

test("hello after the end carries the result; after sudden death starts it carries that deadline", () => {
  const state = join(fresh(), "guest", null).state;
  const match = startMatch(state.match, 0);
  const sudden = timeUp(match, match.endsAt);
  assert.equal(messages.hello({ ...state, match: sudden }, 1, 1).suddenEndsAt, sudden.suddenEndsAt);
  const over = timeUp(sudden, sudden.suddenEndsAt);
  const hello = messages.hello({ ...state, match: over }, 1, 1);
  assert.deepEqual([hello.phase, hello.result, hello.reason], ["finished", "draw", "sudden_death"]);
});

test("the other messages: start, score, overtime and end", () => {
  const state = join(fresh(), "guest", null).state;
  const match = startMatch(state.match, 100);
  assert.deepEqual(messages.start(match, 7), {
    type: "start", cards: match.cards, startAt: match.startAt, endsAt: match.endsAt, serverNow: 7,
  });
  const ahead = applyAnswer(match, 1, { n: 0, correct: true }, match.startAt).match;
  assert.deepEqual(messages.score(ahead, 1), { type: "score", you: 1, them: 0 });
  assert.deepEqual(messages.score(ahead, 2), { type: "score", you: 0, them: 1 });
  const timedOut = timeUp(ahead, ahead.endsAt);
  assert.deepEqual([timedOut.phase, messages.end(timedOut, 1).result, messages.end(timedOut, 2).result], ["finished", "win", "lose"]);
  assert.deepEqual(messages.end(timedOut, 2), { type: "end", result: "lose", reason: "time", you: 0, them: 1, answers: { you: [], them: [true] } });
  const level = timeUp(match, match.endsAt);
  assert.deepEqual(messages.overtime(level, 9), { type: "overtime", endsAt: level.suddenEndsAt, serverNow: 9 });
  assert.deepEqual(messages.error("no"), { type: "error", message: "no" });
  assert.deepEqual(messages.error("Too fast.", { next: 4 }), { type: "error", message: "Too fast.", next: 4 });
});

test("game settings: bands default to the top 300 and must be a non-empty subset of 100, 300, 500, 1000", () => {
  assert.deepEqual(parseGameSettings({}), { bands: [100, 300], dir: "fr-en", seconds: 30, mode: "meaning", tenses: [] });
  assert.deepEqual(parseGameSettings({ bands: [100] }), { bands: [100], dir: "fr-en", seconds: 30, mode: "meaning", tenses: [] });
  assert.deepEqual(parseGameSettings({ bands: [500, 100, 500] }), { bands: [100, 500], dir: "fr-en", seconds: 30, mode: "meaning", tenses: [] }); // sorted, no repeats
  assert.deepEqual(parseGameSettings({ bands: [1000], other: "ignored" }), { bands: [1000], dir: "fr-en", seconds: 30, mode: "meaning", tenses: [] });
  // the older "top N" form is still understood
  assert.deepEqual(parseGameSettings({ maxRank: 500 }), { bands: [100, 300, 500], dir: "fr-en", seconds: 30, mode: "meaning", tenses: [] });
  for (const bad of [{ maxRank: 50 }, { maxRank: "300" }, { bands: [] }, { bands: [50] }, { bands: "100" }, { bands: [100, "300"] }, { bands: null }, null, [], "x"]) {
    assert.throws(() => parseGameSettings(bad), { status: 400 }, JSON.stringify(bad));
  }
});

test("game settings: a language only gets the bands it has verbs for, and no conjugation unless it has any", () => {
  // Hindi has 100 verbs and meaning questions only
  assert.deepEqual(parseGameSettings({}, "hi").bands, [100]); // the default 100 + 300 is cut down to what exists
  assert.deepEqual(parseGameSettings({ bands: [100] }, "hi").bands, [100]);
  assert.deepEqual(parseGameSettings({ mode: "choice" }, "hi").mode, "choice");
  for (const bad of [{ bands: [300] }, { bands: [100, 1000] }, { maxRank: 500 }, { mode: "conj" }, { mode: "both" }]) {
    assert.throws(() => parseGameSettings(bad, "hi"), { status: 400 }, JSON.stringify(bad));
  }
  // the others are unchanged
  assert.deepEqual(parseGameSettings({}, "fr").bands, [100, 300]);
  assert.equal(parseGameSettings({ bands: [1000], mode: "both" }, "es").mode, "both");
  // and without a language nothing extra is checked
  assert.deepEqual(parseGameSettings({ bands: [1000], mode: "conj" }).bands, [1000]);
});

test("conjugation answers and reports are refused for a language without conjugation", () => {
  assert.throws(() => requireConjugation("hi", "conj"), { status: 400 });
  assert.doesNotThrow(() => requireConjugation("hi", "meaning"));
  for (const lang of ["fr", "it", "es"]) assert.doesNotThrow(() => requireConjugation(lang, "conj"));
});

test("game settings: dir is the language into English by default, or English into the language", () => {
  assert.equal(parseGameSettings({ dir: "en-fr" }).dir, "en-fr");
  assert.equal(parseGameSettings({ dir: "fr-en", bands: [100] }).dir, "fr-en");
  for (const bad of [{ dir: "en" }, { dir: "" }, { dir: null }, { dir: 1 }, { dir: ["en-fr"] }]) {
    assert.throws(() => parseGameSettings(bad), { status: 400 }, JSON.stringify(bad));
  }
});

test("game settings: seconds is the length of the race, one of the offered lengths, 30 by default", () => {
  for (const seconds of [30, 60, 120, 300, 1800]) assert.equal(parseGameSettings({ seconds }).seconds, seconds);
  for (const bad of [{ seconds: 45 }, { seconds: 0 }, { seconds: "60" }, { seconds: null }, { seconds: -30 }, { seconds: [60] }, { seconds: 3600 }]) {
    assert.throws(() => parseGameSettings(bad), { status: 400 }, JSON.stringify(bad));
  }
});

test("game settings: mode is meaning by default, or conjugation, both, or multiple choice; tenses are keys, [] meaning all", () => {
  for (const mode of ["meaning", "conj", "both", "choice"]) assert.equal(parseGameSettings({ mode }).mode, mode);
  assert.deepEqual(parseGameSettings({}).tenses, []);
  assert.deepEqual(parseGameSettings({ mode: "conj", tenses: ["present", "passe_compose", "present"] }).tenses, ["present", "passe_compose"]); // no repeats
  for (const bad of [{ mode: "verbs" }, { mode: "" }, { mode: null }, { mode: ["conj"] }, { tenses: "present" }, { tenses: [1] }, { tenses: ["Present"] },
    { tenses: ["no spaces"] }, { tenses: [null] }, { tenses: Array.from({ length: 21 }, (_, i) => "t" + String.fromCharCode(97 + (i % 26))) }, { tenses: null }]) {
    assert.throws(() => parseGameSettings(bad), { status: 400 }, JSON.stringify(bad));
  }
});

test("conjugation: every card is dealt a roll, in the start and hello messages; meaning matches carry none", () => {
  const meaning = startMatch(newMatch(buildCards([100, 300]), 30), 0);
  assert.equal("rolls" in meaning, false);
  assert.equal("rolls" in messages.start(meaning, 0), false);
  const choice = startMatch(newMatch(buildCards([100, 300]), 30, "choice"), 0);
  assert.equal(choice.rolls.length, choice.cards.length); // multiple choice deals rolls too: they pick the options
  assert.deepEqual(messages.start(choice, 0).rolls, choice.rolls);
  const conj = startMatch(newMatch(buildCards([100, 300]), 30, "conj"), 0);
  assert.equal(conj.rolls.length, conj.cards.length);
  assert.ok(conj.rolls.every(roll => Number.isInteger(roll) && roll >= 0));
  assert.deepEqual(messages.start(conj, 0).rolls, conj.rolls);
  const state = { ...fresh(), subs: ["host", "guest"], names: ["Hana", "Gus"], match: conj };
  assert.deepEqual(messages.hello(state, 2, 5).rolls, conj.rolls);
  // the dealing can be made repeatable
  assert.deepEqual(newMatch([1, 2, 3], 30, "both", () => 0.5).rolls, [500000000, 500000000, 500000000]);
  assert.notDeepEqual(newMatch(buildCards([100]), 30, "both").rolls, newMatch(buildCards([100]), 30, "both").rolls);
});

test("the head-to-head message is the same record seen from each seat", () => {
  const record = { host: 5, guest: 2, draws: 1 };
  assert.deepEqual(messages.history(record, 1), { type: "history", you: 5, them: 2, draws: 1 });
  assert.deepEqual(messages.history(record, 2), { type: "history", you: 2, them: 5, draws: 1 });
});
