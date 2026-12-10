// The JSON messages the server sends to a player's browser (spec: versus-game.md, "WebSocket messages").
// Pure functions of the stored state, so they are easy to test. `seat` is 1 (host) or 2 (guest).

import { readyOf } from "./lobby.js";
import { resultFor, resultsFor, scoresFor } from "./rules.js";

// Both names, "Player 1" / "Player 2" when someone shares none; null for a guest seat nobody has taken yet.
export function displayNames(state) {
  return [state.names[0] ?? "Player 1", state.subs[1] === null ? null : (state.names[1] ?? "Player 2")];
}

// `extra` fields ride along; a refused answer carries `next`, the card the server expects, so the browser can
// get back in step (it moves on to the next card at once, before the server has confirmed).
export const error = (message, extra = {}) => ({ type: "error", message, ...extra });

// Who is ready (before the race) or wants a rematch (after it), from this seat's point of view.
export const readyFor = (state, seat) => {
  const flags = readyOf(state);
  return { you: flags[seat - 1], them: flags[2 - seat] };
};

export const ready = (state, seat) => ({ type: "ready", ...readyFor(state, seat) });

// The two players' record against each other (db/games.js headToHead), from this seat's point of view:
// how many games you have won, how many they have, and how many were drawn.
export const history = (record, seat) => ({
  type: "history",
  you: seat === 1 ? record.host : record.guest,
  them: seat === 1 ? record.guest : record.host,
  draws: record.draws,
});

export const joined = state => ({ type: "joined", names: displayNames(state) });

// The clock fields every browser needs once a match is under way. `serverNow` lets it work out how far its own
// clock is from ours; the browser's timer is only a display, the server decides when things end.
function clock(match, now) {
  return {
    cards: match.cards,
    ...(match.rolls && { rolls: match.rolls }),
    startAt: match.startAt,
    endsAt: match.endsAt,
    ...(match.suddenEndsAt !== null && { suddenEndsAt: match.suddenEndsAt }),
    serverNow: now,
  };
}

export const start = (match, now) => ({ type: "start", ...clock(match, now) });

export const score = (match, seat) => ({ type: "score", ...scoresFor(match, seat) });

export const overtime = (match, now) => ({ type: "overtime", endsAt: match.suddenEndsAt, serverNow: now });

export const end = (match, seat) => ({
  type: "end",
  result: resultFor(match, seat),
  reason: match.reason,
  ...scoresFor(match, seat),
  answers: resultsFor(match, seat), // right/wrong per card for both players, for the review after the race
});

// Sent when a socket connects, and again on every reconnect: everything needed to catch up from nothing.
// `next` is the index of the card this player should answer next.
export function hello(state, seat, now) {
  const { match } = state;
  const message = {
    type: "hello", you: seat, phase: match.phase, settings: state.settings, names: displayNames(state), ready: readyFor(state, seat),
  };
  if (match.phase === "waiting") return message;
  return {
    ...message,
    ...clock(match, now),
    next: match.players[seat - 1].next,
    scores: scoresFor(match, seat), // nested: `you` at the top level is the seat number
    ...(match.phase === "finished" && { result: resultFor(match, seat), reason: match.reason, answers: resultsFor(match, seat) }),
  };
}
