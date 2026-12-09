// Who is in a match, with no sockets involved: invite codes and seating. Pure, so `node --test` covers it.
//
// The Durable Object keeps a "state" object of this shape (the race itself is `state.match`, see rules.js):
//   { lang, settings, subs: [hostSub, guestSub | null], names: [hostName | null, guestName | null], match, expiresAt,
//     cleanupAt, ready: [hostReady, guestReady] }
// `ready` means "ready to start" while the match is waiting, and "wants a rematch" once it is finished.
// A name is the player's public scoreboard name, or null for "none shared" (shown as Player 1 / Player 2).

// 31 characters: A-Z and 2-9 without the look-alikes I, L, O (and the digits 0, 1). Six of them is ~887 million codes.
const ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
export const CODE_PATTERN = /^[A-HJKMNP-Z2-9]{6}$/;

// `randomByte` returns a whole number 0-255 (inject one in tests). Bytes at or above 248 are skipped so that every
// character is equally likely (248 = 31 * 8).
export function generateCode(randomByte = () => crypto.getRandomValues(new Uint8Array(1))[0]) {
  let code = "";
  while (code.length < 6) {
    const byte = randomByte();
    if (byte < 248) code += ALPHABET[byte % ALPHABET.length];
  }
  return code;
}

// A code typed or pasted by a person: any letter case, stray spaces. -> the clean code, or null if it cannot be one.
export function cleanCode(text) {
  const code = String(text ?? "").trim().toUpperCase();
  return CODE_PATTERN.test(code) ? code : null;
}

// Someone opens the match's socket. -> { state, seat, claimed? } or { error }.
// The host and the guest can always come back to their own seat (a refresh, a second tab). The first other person to
// arrive while the guest seat is empty takes it (`claimed`); anyone after that is turned away.
export function join(state, sub, name) {
  const { subs } = state;
  if (sub === subs[0]) return { state: withName(state, 0, name), seat: 1 };
  if (sub === subs[1]) return { state: withName(state, 1, name), seat: 2 };
  if (subs[1] === null && state.match.phase === "waiting") {
    return { state: { ...state, subs: [subs[0], sub], names: [state.names[0], name] }, seat: 2, claimed: true };
  }
  return { error: "This match is full." };
}

function withName(state, index, name) {
  const names = [...state.names];
  names[index] = name;
  return { ...state, names };
}

// Every player has a seat once they join; both have joined when the guest seat is filled.
export const bothSeated = state => state.subs[1] !== null;

// ---- ready-up (before the first race) and rematch (after it): the same button and the same flags ----

// [hostReady, guestReady]. A match stored before ready-up existed has no flags: nobody is ready.
export const readyOf = state => state.ready ?? [false, false];

// Player `seat` (1 or 2) says they are ready (or not). -> the new state.
export function setReady(state, seat, ready) {
  const flags = [...readyOf(state)];
  flags[seat - 1] = ready;
  return { ...state, ready: flags };
}

// Both players are in the room and both said ready: time to start.
export const bothReady = state => bothSeated(state) && readyOf(state).every(Boolean);
