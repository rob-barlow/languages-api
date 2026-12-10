// The 1v1 race rules (src/game/rules.js). No database or sockets: just a match object and a clock.

import test from "node:test";
import assert from "node:assert/strict";
import { GAME } from "../src/config.js";
import {
  applyAnswer, buildCards, lead, newMatch, nextDeadline, resultFor, scoresFor, startMatch, timeRules, timeUp,
  forfeit, ranksIn, resultsFor,
} from "../src/game/rules.js";

const T0 = 1_000_000; // when the match is started (ms); play begins COUNTDOWN_MS later
const START = T0 + GAME.COUNTDOWN_MS;
const GAP = GAME.MIN_ANSWER_GAP_MS;

const started = () => startMatch(newMatch(buildCards([100, 300])), T0);

// Plays a list of answers "who:c" (correct) or "who:w" (wrong), each GAP+1 ms after that player's previous answer
// (the first at START). Returns the match after them; a refusal fails the test, so a move that should be refused
// is tested with applyAnswer directly.
function play(match, moves) {
  for (const move of moves) {
    const [who, outcome] = [Number(move[0]), move[2]];
    const player = match.players[who - 1];
    const at = player.lastAt === null ? START : player.lastAt + GAP + 1;
    const { match: next, error } = applyAnswer(match, who, { n: player.next, correct: outcome === "c" }, at);
    assert.equal(error, undefined, `move ${move} was refused: ${error}`);
    match = next;
  }
  return match;
}

test("a new match waits; starting it sets the countdown and the end of the race", () => {
  const m = newMatch([1, 2, 3]);
  assert.equal(m.phase, "waiting");
  assert.equal(nextDeadline(m), null);
  const s = startMatch(m, T0);
  assert.equal(s.phase, "playing");
  assert.equal(s.startAt, START);
  assert.equal(s.endsAt, START + 30000);
  assert.equal(nextDeadline(s), s.endsAt);
  assert.equal(m.phase, "waiting"); // the original is untouched
});

test("a correct answer scores and moves that player on; a wrong one only moves them on", () => {
  let m = started();
  m = play(m, ["1:c", "1:w", "2:c"]);
  assert.deepEqual(m.players.map(p => p.next), [2, 1]);
  assert.deepEqual(scoresFor(m, 1), { you: 1, them: 1 });
  assert.equal(lead(m, 1), 0);
  m = play(m, []);
  assert.equal(m.phase, "playing");
});

test("scores and lead are shown from each player's point of view", () => {
  const m = play(started(), ["1:c", "1:c", "2:c"]);
  assert.deepEqual(scoresFor(m, 1), { you: 2, them: 1 });
  assert.deepEqual(scoresFor(m, 2), { you: 1, them: 2 });
  assert.equal(lead(m, 1), 1);
  assert.equal(lead(m, 2), -1);
});

test("being 5 ahead ends the match at once; 4 ahead does not", () => {
  let m = play(started(), ["1:c", "1:c", "1:c", "1:c"]);
  assert.equal(m.phase, "playing");
  m = play(m, ["1:c"]);
  assert.equal(m.phase, "finished");
  assert.deepEqual([m.winner, m.reason], [1, "lead"]);
  assert.deepEqual([resultFor(m, 1), resultFor(m, 2)], ["win", "lose"]);
  assert.equal(nextDeadline(m), null);
});

test("the lead counts the difference, not the total", () => {
  // 1 gets 5 right but 2 got 1 right: the lead is 4, so the match goes on. A 6th makes it 5.
  let m = play(started(), ["2:c", "1:c", "1:c", "1:c", "1:c", "1:c"]);
  assert.equal(m.phase, "playing");
  m = play(m, ["1:c"]);
  assert.deepEqual([m.phase, m.winner], ["finished", 1]);
});

test("player 2 can win by lead too", () => {
  const m = play(started(), ["2:c", "2:c", "2:c", "2:c", "2:c"]);
  assert.deepEqual([m.winner, m.reason, resultFor(m, 2)], [2, "lead", "win"]);
});

test("when time runs out the higher score wins", () => {
  const m = timeUp(play(started(), ["1:c", "2:c", "2:c"]), started().endsAt);
  assert.deepEqual([m.phase, m.winner, m.reason], ["finished", 2, "time"]);
});

test("timeUp before the deadline, or when nothing is due, changes nothing", () => {
  const m = started();
  assert.equal(timeUp(m, m.endsAt - 1), m);
  const waiting = newMatch([1]);
  assert.equal(timeUp(waiting, 9e12), waiting);
});

test("a level score goes to sudden death", () => {
  const level = play(started(), ["1:c", "2:c"]);
  const m = timeUp(level, level.endsAt);
  assert.equal(m.phase, "sudden_death");
  assert.equal(m.suddenEndsAt, level.endsAt + GAME.SUDDEN_DEATH_MS);
  assert.equal(nextDeadline(m), m.suddenEndsAt);
  assert.equal(resultFor(m, 1), null);
});

test("nobody scoring at all is also level, so also sudden death", () => {
  const m = started();
  assert.equal(timeUp(m, m.endsAt).phase, "sudden_death");
});

test("in sudden death the next correct answer wins, whoever gives it", () => {
  let m = timeUp(play(started(), ["1:c", "2:c"]), started().endsAt);
  const at = m.endsAt + 1000;
  // a wrong answer first: the match goes on
  ({ match: m } = applyAnswer(m, 1, { n: 1, correct: false }, at));
  assert.equal(m.phase, "sudden_death");
  // player 2 is next with a right answer
  ({ match: m } = applyAnswer(m, 2, { n: 1, correct: true }, at + 10));
  assert.deepEqual([m.phase, m.winner, m.reason], ["finished", 2, "sudden_death"]);
});

test("sudden death with no correct answer ends in a draw", () => {
  const sudden = timeUp(started(), started().endsAt);
  const m = timeUp(sudden, sudden.suddenEndsAt);
  assert.deepEqual([m.phase, m.winner, m.reason], ["finished", null, "sudden_death"]);
  assert.deepEqual([resultFor(m, 1), resultFor(m, 2)], ["draw", "draw"]);
  assert.equal(timeUp(sudden, sudden.suddenEndsAt - 1), sudden); // not yet
});

test("answers are refused before the start, after the end, and once finished", () => {
  const m = started();
  assert.match(applyAnswer(m, 1, { n: 0, correct: true }, START - 1).error, /not started/);
  assert.match(applyAnswer(m, 1, { n: 0, correct: true }, m.endsAt + 1).error, /Time is up/);
  assert.equal(applyAnswer(m, 1, { n: 0, correct: true }, m.endsAt).error, undefined); // exactly at the end still counts
  assert.match(applyAnswer(newMatch([1]), 1, { n: 0, correct: true }, START).error, /not in progress/);
  const done = play(m, ["1:c", "1:c", "1:c", "1:c", "1:c"]);
  assert.match(applyAnswer(done, 2, { n: 0, correct: true }, START + 9000).error, /not in progress/);
});

test("an answer after the end of sudden death is refused", () => {
  const sudden = timeUp(started(), started().endsAt);
  assert.match(applyAnswer(sudden, 1, { n: 0, correct: true }, sudden.suddenEndsAt + 1).error, /Time is up/);
});

test("answers must be for the player's next card, in order", () => {
  const m = started();
  assert.match(applyAnswer(m, 1, { n: 1, correct: true }, START).error, /next card/); // skipping ahead
  const { match: after } = applyAnswer(m, 1, { n: 0, correct: true }, START);
  assert.match(applyAnswer(after, 1, { n: 0, correct: true }, START + GAP).error, /next card/); // repeating
  assert.equal(applyAnswer(after, 2, { n: 0, correct: true }, START).error, undefined); // the other player is unaffected
});

test("at most one answer per 500 ms from a player; refusals change nothing and do not reset the gap", () => {
  const m = started();
  const { match: first } = applyAnswer(m, 1, { n: 0, correct: true }, START);
  const tooSoon = applyAnswer(first, 1, { n: 1, correct: true }, START + GAP - 1);
  assert.match(tooSoon.error, /Too fast/);
  assert.equal(tooSoon.match, first);
  assert.equal(applyAnswer(first, 1, { n: 1, correct: true }, START + GAP).error, undefined);
  assert.equal(applyAnswer(first, 2, { n: 0, correct: true }, START + 1).error, undefined); // the gap is per player
});

test("applyAnswer never changes the match it was given", () => {
  const m = started();
  const copy = structuredClone(m);
  applyAnswer(m, 1, { n: 0, correct: true }, START);
  assert.deepEqual(m, copy);
});

test("ranksIn: each band is the ranks after the previous band, up to its own name", () => {
  assert.deepEqual(ranksIn([100]), Array.from({ length: 100 }, (_, i) => i + 1));
  assert.deepEqual(ranksIn([300]), Array.from({ length: 200 }, (_, i) => i + 101));
  assert.deepEqual(ranksIn([500, 100]).length, 100 + 200); // bands 1-100 and 301-500, whatever order they come in
  assert.equal(ranksIn([100, 500]).includes(200), false);
  assert.equal(ranksIn(GAME.BANDS).length, 1000);
});

test("cards: enough ranks for the race, all within the ticked bands", () => {
  for (const bands of [[100], [300], [500], [1000], [100, 500], [300, 1000], GAME.BANDS]) {
    const cards = buildCards(bands);
    const pool = new Set(ranksIn(bands));
    assert.equal(cards.length, 120);
    assert.ok(cards.every(rank => pool.has(rank)), `bands ${bands}`);
  }
});

test("cards: no verb twice in a row, even across a reshuffle (Top 100 needs one)", () => {
  for (let run = 0; run < 200; run++) {
    const cards = buildCards([100]);
    for (let i = 1; i < cards.length; i++) assert.notEqual(cards[i], cards[i - 1], `run ${run}, position ${i}`);
  }
});

test("cards: within one pass of the pool no verb repeats", () => {
  const cards = buildCards([100, 300]);
  assert.equal(new Set(cards).size, 120); // 120 < 300, so all different
  const top100 = buildCards([100]);
  assert.equal(new Set(top100.slice(0, 100)).size, 100); // the first full deal uses every verb once
});

test("cards: same random source, same cards; different source, different cards", () => {
  const seeded = () => {
    let x = 12345;
    return () => ((x = (x * 1103515245 + 12345) % 2147483648) / 2147483648);
  };
  assert.deepEqual(buildCards([100, 300], 30, seeded()), buildCards([100, 300], 30, seeded()));
  assert.notDeepEqual(buildCards([100, 300], 30, seeded()), buildCards([100, 300], 30));
});

test("time rules: each length of race has its own duration, early-win lead, and enough cards for the fastest pace", () => {
  assert.deepEqual(GAME.TIMES.map(t => t.seconds), [30, 60, 120, 300, 1800]);
  for (const { seconds, lead } of GAME.TIMES) {
    const rules = timeRules(seconds);
    assert.equal(rules.playMs, seconds * 1000);
    assert.equal(rules.leadToWin, lead);
    // cards for the race plus sudden death, answering as fast as is allowed
    assert.equal(rules.cardCount, (seconds * 1000 + GAME.SUDDEN_DEATH_MS) / GAME.MIN_ANSWER_GAP_MS);
    assert.equal(buildCards([100], seconds).length, rules.cardCount);
  }
  assert.equal(timeRules().playMs, 30000); // no length given: 30 seconds
  assert.equal(timeRules().cardCount, 120);
  const leads = GAME.TIMES.map(t => t.lead);
  assert.deepEqual(leads, [...leads].sort((a, b) => a - b)); // a longer race never needs a smaller lead
});

test("a longer race lasts as long as the host chose, and the early-win lead is the one for that length", () => {
  const long = startMatch(newMatch(buildCards([100, 300], 300), 300), T0);
  assert.equal(long.endsAt, START + 300000);
  assert.equal(long.leadToWin, 20);
  // 19 ahead is not enough in a 5 minute race, 20 is
  let m = long;
  for (let i = 0; i < 19; i++) m = applyAnswer(m, 1, { n: i, correct: true }, START + (i + 1) * 600).match;
  assert.equal(m.phase, "playing");
  m = applyAnswer(m, 1, { n: 19, correct: true }, START + 20 * 600).match;
  assert.equal(m.phase, "finished");
  assert.equal(m.reason, "lead");
  // a match saved before this setting existed has no playMs or leadToWin and behaves as a 30 second race
  const old = { ...newMatch([1, 2, 3]) };
  delete old.playMs;
  delete old.leadToWin;
  assert.equal(startMatch(old, T0).endsAt, START + 30000);
});

test("forfeit: leaving during the race (or its countdown) gives the other player the win, scores unchanged", () => {
  for (const [leaver, winner] of [[1, 2], [2, 1]]) {
    let m = started(); // still in the 3-2-1
    const early = forfeit(m, leaver);
    assert.equal(early.phase, "finished");
    assert.deepEqual([early.winner, early.reason], [winner, "forfeit"]);
    m = applyAnswer(m, 1, { n: 0, correct: true }, START).match;
    const mid = forfeit(m, leaver);
    assert.deepEqual([mid.winner, mid.reason, mid.players[0].correct], [winner, "forfeit", 1]);
    assert.equal(resultFor(mid, winner), "win");
    assert.equal(resultFor(mid, leaver), "lose");
  }
});

test("forfeit: sudden death too; but not before the race is on, and not once it is over", () => {
  const level = timeUp(started(), started().endsAt);
  assert.equal(level.phase, "sudden_death");
  assert.deepEqual([forfeit(level, 2).winner, forfeit(level, 2).reason], [1, "forfeit"]);
  const waiting = newMatch(buildCards([100]));
  assert.equal(forfeit(waiting, 1), waiting); // nothing to forfeit: unchanged
  const over = forfeit(started(), 1);
  assert.equal(forfeit(over, 2), over); // already decided: the first result stands
});

test("each player's right and wrong answers are kept by card, and seen from either side", () => {
  let m = started();
  m = applyAnswer(m, 1, { n: 0, correct: true }, START).match;
  m = applyAnswer(m, 2, { n: 0, correct: false }, START + 10).match;
  m = applyAnswer(m, 1, { n: 1, correct: false }, START + 700).match;
  assert.deepEqual(resultsFor(m, 1), { you: [true, false], them: [false] });
  assert.deepEqual(resultsFor(m, 2), { you: [false], them: [true, false] });
  assert.deepEqual(resultsFor(newMatch([1]), 1), { you: [], them: [] });
});
