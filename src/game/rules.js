// The rules of the 1v1 verb race, with no Cloudflare, sockets or clocks of its own, so `node --test` can
// exercise every case. The Durable Object (step 2) feeds it events and the current time, and stores the result.
//
// A match is a plain JSON object (so it can be kept in Durable Object storage):
//   {
//     phase:      'waiting' | 'playing' | 'sudden_death' | 'finished',
//     cards:      [rank, ...]            the verbs, as popularity ranks, the same for both players
//     rolls:      [n, ...]               one random number per card, only when conjugation is asked (see newMatch)
//     startAt:    ms                     when the clock starts (after the countdown); null until then
//     playMs:     ms                     how long the race lasts (the host's choice; see GAME.TIMES)
//     leadToWin:  n                      being this many correct answers ahead ends the race early
//     endsAt:     ms                     end of the race
//     suddenEndsAt: ms                   end of sudden death (only once it has begun)
//     players:    [P1, P2]               each { next, correct, lastAt, results }: next card index, correct count, last
//                                        answer time, and right/wrong (true/false) for every card answered so far, by index
//     winner:     1 | 2 | null           set when finished; null with a reason means a draw
//     reason:     'lead' | 'time' | 'sudden_death' | 'forfeit' | null
//   }
// Players are numbered 1 (the host) and 2 (the guest) everywhere outside the `players` array, which is 0-based.
//
// Every function returns a new match and leaves its input alone. `applyAnswer` also returns an `error`
// string when it refuses something (the match is then unchanged).

import { GAME } from "../config.js";

const newPlayer = () => ({ next: 0, correct: 0, lastAt: null, results: [] });

// The rules that depend on the length of race the host chose: how long it lasts, the lead that ends it early, and how
// many cards to deal (enough for the fastest possible answerer to the end of sudden death).
export function timeRules(seconds = GAME.DEFAULT_SECONDS) {
  const { lead } = GAME.TIMES.find(t => t.seconds === seconds) ?? GAME.TIMES[0];
  const playMs = seconds * 1000;
  return { playMs, leadToWin: lead, cardCount: Math.ceil((playMs + GAME.SUDDEN_DEATH_MS) / GAME.MIN_ANSWER_GAP_MS) };
}

// `mode` is the host's choice of questions (GAME.MODES). Unless it is 'meaning', every card also gets a roll: a random
// number the browsers turn into the tense and person to ask for (and, in 'both', meaning or conjugation), or into the
// four options to pick from (in 'choice'), the same way on both sides, so the server needs to know nothing about any
// language's verbs. `random` is injectable for tests.
export function newMatch(cards, seconds, mode = GAME.DEFAULT_MODE, random = Math.random) {
  const { playMs, leadToWin } = timeRules(seconds);
  return {
    phase: "waiting",
    cards,
    ...(mode !== "meaning" && { rolls: cards.map(() => Math.floor(random() * 1e9)) }),
    playMs,
    leadToWin,
    startAt: null,
    endsAt: null,
    suddenEndsAt: null,
    players: [newPlayer(), newPlayer()],
    winner: null,
    reason: null,
  };
}

// Both players are here: the clock starts after the countdown.
export function startMatch(match, now) {
  const startAt = now + GAME.COUNTDOWN_MS;
  return { ...match, phase: "playing", startAt, endsAt: startAt + (match.playMs ?? timeRules().playMs) };
}

// How many correct answers player `who` (1 or 2) is ahead by; negative when behind.
export function lead(match, who) {
  const [me, them] = who === 1 ? match.players : [match.players[1], match.players[0]];
  return me.correct - them.correct;
}

// { you, them } correct counts from player `who`'s point of view.
export function scoresFor(match, who) {
  const [me, them] = who === 1 ? match.players : [match.players[1], match.players[0]];
  return { you: me.correct, them: them.correct };
}

// { you, them }: for every card each player has answered, whether they got it right (true/false), by card index, from
// player `who`'s point of view. This is all a player learns about the other's answers: never what they typed.
export function resultsFor(match, who) {
  const [me, them] = who === 1 ? match.players : [match.players[1], match.players[0]];
  return { you: me.results ?? [], them: them.results ?? [] };
}

// 'win' | 'lose' | 'draw' for player `who`, or null while the match is still going.
export function resultFor(match, who) {
  if (match.phase !== "finished") return null;
  if (match.winner === null) return "draw";
  return match.winner === who ? "win" : "lose";
}

// When the Durable Object's alarm should next go off (ms), or null if nothing is due.
export function nextDeadline(match) {
  if (match.phase === "playing") return match.endsAt;
  if (match.phase === "sudden_death") return match.suddenEndsAt;
  return null;
}

const finish = (match, winner, reason) => ({ ...match, phase: "finished", winner, reason });

// Player `who` (1 or 2) answered card number `n`, rightly or wrongly. Wrong answers and skips are the same
// thing here: they move the player on and score nothing.
// -> { match, error? }. When `error` is set, the answer was refused and `match` is unchanged.
export function applyAnswer(match, who, { n, correct }, now) {
  const refuse = error => ({ match, error });

  if (match.phase !== "playing" && match.phase !== "sudden_death") return refuse("The match is not in progress.");
  if (now < match.startAt) return refuse("The match has not started yet.");
  const deadline = match.phase === "playing" ? match.endsAt : match.suddenEndsAt;
  if (now > deadline) return refuse("Time is up.");

  const me = match.players[who - 1];
  if (n !== me.next) return refuse("That is not your next card.");
  if (me.lastAt !== null && now - me.lastAt < GAME.MIN_ANSWER_GAP_MS) return refuse("Too fast.");

  const players = match.players.map((p, i) =>
    i === who - 1
      ? { next: p.next + 1, correct: p.correct + (correct ? 1 : 0), lastAt: now, results: [...(p.results ?? []), correct] }
      : p,
  );
  const updated = { ...match, players };

  if (correct) {
    if (match.phase === "sudden_death") return { match: finish(updated, who, "sudden_death") };
    if (lead(updated, who) >= (match.leadToWin ?? timeRules().leadToWin)) return { match: finish(updated, who, "lead") };
  }
  return { match: updated };
}

// Player `who` (1 or 2) clicked Leave during the race: the other player wins. Only while a race is on (the
// countdown counts); at any other time it changes nothing. The scores stay as they were.
export function forfeit(match, who) {
  if (match.phase !== "playing" && match.phase !== "sudden_death") return match;
  return finish(match, who === 1 ? 2 : 1, "forfeit");
}

// The alarm went off. If the current phase has run out: the race ends (higher score wins, level goes to
// sudden death) or sudden death ends (a draw). Called too early, or when nothing is due, it changes nothing.
export function timeUp(match, now) {
  if (match.phase === "playing" && now >= match.endsAt) {
    const [a, b] = match.players;
    if (a.correct !== b.correct) return finish(match, a.correct > b.correct ? 1 : 2, "time");
    return { ...match, phase: "sudden_death", suddenEndsAt: match.endsAt + GAME.SUDDEN_DEATH_MS };
  }
  if (match.phase === "sudden_death" && now >= match.suddenEndsAt) return finish(match, null, "sudden_death");
  return match;
}

// Every verb rank in the ticked bands. A band is named by its last rank (GAME.BANDS), so [100, 500] is
// ranks 1-100 and 301-500.
export function ranksIn(bands) {
  const ranks = [];
  GAME.BANDS.forEach((to, i) => {
    if (!bands.includes(to)) return;
    for (let rank = (i ? GAME.BANDS[i - 1] : 0) + 1; rank <= to; rank++) ranks.push(rank);
  });
  return ranks;
}

// The cards for a match: timeRules(seconds).cardCount verb ranks drawn from the ticked bands. The pool is shuffled and dealt in
// order; if more cards are needed than the pool holds (Top 100 needs 120 for a 30 second race), it is shuffled again and dealt on, never
// repeating the verb that came just before. `random` returns a number in [0, 1) (inject one in tests).
export function buildCards(bands, seconds, random = Math.random) {
  const { cardCount } = timeRules(seconds);
  const pool = ranksIn(bands);
  const cards = [];
  while (cards.length < cardCount) {
    const deal = shuffled(pool, random);
    // Between two shuffles the same verb could end one and start the next: swap it away.
    if (cards.length > 0 && deal[0] === cards.at(-1)) [deal[0], deal[1]] = [deal[1], deal[0]];
    cards.push(...deal);
  }
  return cards.slice(0, cardCount);
}

// A shuffled copy of the ranks (Fisher-Yates).
function shuffled(pool, random) {
  const ranks = [...pool];
  for (let i = ranks.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [ranks[i], ranks[j]] = [ranks[j], ranks[i]];
  }
  return ranks;
}
