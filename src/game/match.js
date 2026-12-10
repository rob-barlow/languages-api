// The Durable Object: one instance per match, reached by the match's code. It owns the sockets, the storage and the
// alarm; every decision about the race itself is made by rules.js, and every message is built by messages.js.
//
// It uses the WebSocket Hibernation API: between messages the object can be evicted from memory, and everything it
// needs is rebuilt from storage (the match) and from the open sockets (who is connected).
//
// Reading order: setup() -> fetch() (someone connects) -> webSocketMessage() (ready, or an answer) -> alarm() (time passes).

import { DurableObject } from "cloudflare:workers";
import { completeGame, createRematch, expireGame, headToHead } from "../db/games.js";
import { bothReady, join, readyOf, setReady } from "./lobby.js";
import * as messages from "./messages.js";
import { applyAnswer, buildCards, forfeit, newMatch, nextDeadline, startMatch, timeUp } from "./rules.js";

const EXPIRES_AFTER_MS = 10 * 60 * 1000; // a match nobody joins is thrown away after this
const CLEAN_UP_AFTER_MS = 2 * 60 * 1000; // a finished match stays this long (a refresh still shows the result, and there is time to agree a rematch)

// What the games table needs to find this match's row.
const gameKey = state => ({ code: state.code, createdAt: state.createdAt, guestSub: state.subs[1] });

// Sends a message to a connection that may already be closing: a player can leave or be cancelled while something is
// still being sent to them (the head-to-head record is sent after a database read, so it can arrive late). Sending on a
// closed socket throws; there is nobody left to tell, so that is not an error.
function sendIfOpen(ws, message) {
  try {
    ws.send(JSON.stringify(message));
  } catch {
    // closed or closing: nothing to do
  }
}

export class Match extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    // Browsers can send "ping" now and then to keep the connection alive; this answers without waking us up.
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
  }

  // Called by the create endpoint. -> false if this code is already taken by an existing match.
  // `code` and `createdAt` (unix seconds) identify this match's row in the games table.
  async setup({ code, createdAt, lang, settings, hostSub, hostName }) {
    if (await this.ctx.storage.get("state")) return false;
    await this.save({
      code,
      createdAt,
      recorded: false, // has the result been written to the games table yet?
      lang,
      settings,
      subs: [hostSub, null],
      names: [hostName, null],
      match: newMatch(buildCards(settings.bands, settings.seconds), settings.seconds, settings.mode),
      ready: [false, false], // ready to start; once finished, wants a rematch
      expiresAt: Date.now() + EXPIRES_AFTER_MS,
      cleanupAt: null,
    });
    return true;
  }

  // Called by the "find a match" endpoint, so the join box can say "not found" before anyone leaves their screen.
  // -> whether a match with this code exists right now (finished and expired matches clean themselves away).
  async exists() {
    return Boolean(await this.load());
  }

  // The host started another match (one unfinished match per host), so this one is closed for both players.
  // `createdAt` guards against a reused code. -> the guest's id if one had joined (so the games row can keep it), or
  // null. A match that finished but whose result was never written gets its
  // result written first, so cancelling can never lose a result.
  async cancel(createdAt) {
    const state = await this.load();
    if (!state || state.createdAt !== createdAt) return null;
    if (state.match.phase === "finished" && !state.recorded) await this.record(state);
    await this.cleanUp("The host started a new match, so this one was cancelled.");
    return state.subs[1];
  }

  // The host pressed Back before anyone joined: close the match so the link leads nowhere. `createdAt` guards against a
  // reused code. -> true if it was closed, false if it was not (a guest has joined, or it has begun: then it is a real
  // match, and leaving it is Leave's business).
  async withdraw(createdAt) {
    const state = await this.load();
    if (!state || state.createdAt !== createdAt) return true; // already gone: the same outcome the host wanted
    if (state.match.phase !== "waiting" || state.subs[1] !== null) return false;
    await this.cleanUp("The host cancelled this match.");
    return true;
  }

  // A browser opens the WebSocket. The Worker has already checked who they are and set X-Player-Sub / X-Player-Name
  // (overwriting anything the browser sent), so those headers can be trusted.
  async fetch(request) {
    if (request.headers.get("Upgrade") !== "websocket") return new Response("Expected a WebSocket.", { status: 426 });
    const sub = request.headers.get("X-Player-Sub");
    const name = decodeURIComponent(request.headers.get("X-Player-Name") || "") || null;

    const { 0: client, 1: server } = new WebSocketPair();
    const state = await this.load();
    if (!state) return this.turnAway(client, server, "There is no such match.");
    const lang = request.headers.get("X-Player-Lang");
    if (lang && lang !== state.lang) return this.turnAway(client, server, "This match is for another language.", { lang: state.lang });

    const joining = join(state, sub, name);
    if (joining.error) return this.turnAway(client, server, joining.error);
    const { seat } = joining;

    this.ctx.acceptWebSocket(server, [String(seat)]);
    server.serializeAttachment({ seat });
    // The same player opening a second tab or refreshing takes over; the old connection is closed.
    for (const old of this.ctx.getWebSockets(String(seat))) if (old !== server) old.close(4000, "Opened somewhere else.");

    const current = joining.state;
    if (joining.claimed || current.names !== state.names) await this.save(current);
    server.send(JSON.stringify(messages.hello(current, seat, Date.now())));
    if (joining.claimed) this.tell(1, () => messages.joined(current));
    // Once both players are here, tell them how they have got on against each other so far.
    if (current.subs[1] !== null) this.ctx.waitUntil(this.tellHistory(current, joining.claimed ? undefined : seat));

    // Nothing starts here: the race begins when both players have said they are ready (see webSocketMessage).
    return new Response(null, { status: 101, webSocket: client });
  }

  // The browser sent something: { type: 'ready', ready: boolean }, an answer { type: 'answer', n, correct } or
  // { type: 'leave' } (the player clicked Leave).
  async webSocketMessage(ws, text) {
    if (typeof text !== "string") return;
    let data;
    try {
      data = JSON.parse(text);
    } catch {
      return ws.send(JSON.stringify(messages.error("Messages must be JSON.")));
    }
    if (data?.type === "ready") return this.onReady(ws, data);
    if (data?.type === "leave") return this.onLeave(ws);
    if (data?.type !== "answer" || !Number.isInteger(data.n) || typeof data.correct !== "boolean") {
      return ws.send(JSON.stringify(messages.error("Unknown message.")));
    }

    const state = await this.load();
    if (!state) return;
    const { seat } = ws.deserializeAttachment();
    const { match, error } = applyAnswer(state.match, seat, data, Date.now());
    if (error) return ws.send(JSON.stringify(messages.error(error, { next: state.match.players[seat - 1].next })));

    const next = { ...state, match, cleanupAt: match.phase === "finished" ? Date.now() + CLEAN_UP_AFTER_MS : null };
    await this.save(next);
    this.tell(1, () => messages.score(match, 1));
    this.tell(2, () => messages.score(match, 2));
    if (match.phase === "finished") {
      this.announceEnd(match);
      await this.record(next);
    }
  }

  // "I'm ready" / "not ready" (or, once the match is over, "I want a rematch"). Ignored while a race is on.
  async onReady(ws, data) {
    if (typeof data.ready !== "boolean") return ws.send(JSON.stringify(messages.error("Unknown message.")));
    let state = await this.load();
    if (!state || (state.match.phase !== "waiting" && state.match.phase !== "finished")) return;
    const { seat } = ws.deserializeAttachment();
    state = setReady(state, seat, data.ready);

    if (bothReady(state) && this.connected(1) && this.connected(2)) {
      if (state.match.phase === "waiting") {
        state = { ...state, ready: [false, false], match: startMatch(state.match, Date.now()) };
        await this.save(state);
        return this.tellBoth(() => messages.start(state.match, Date.now()));
      }
      return this.rematch(state);
    }
    await this.save(state);
    this.tellReady(state);
  }

  // A player clicked Leave. During a race that forfeits it: the other player is told and wins. At any other time
  // there is nothing to forfeit, so it is ignored (closing the dialog is the browser's business).
  async onLeave(ws) {
    const state = await this.load();
    if (!state) return;
    const { seat } = ws.deserializeAttachment();
    const match = forfeit(state.match, seat);
    if (match === state.match) return;
    const next = { ...state, match, cleanupAt: Date.now() + CLEAN_UP_AFTER_MS };
    await this.save(next);
    this.announceEnd(match);
    // Nobody is going to play on, so the room closes at once: no rematch. (If the result could not be written, it
    // stays until the alarm cleans up, which tries once more.)
    if (await this.record(next)) await this.cleanUp(null);
  }

  // Both players want another go: a new game in the same room, with the same players and settings and new cards.
  // The old result is written first (never lost), and the new game gets its own row in the games table.
  async rematch(state) {
    if (!state.recorded) await this.record(state);
    const now = Date.now();
    const createdAt = Math.max(Math.floor(now / 1000), state.createdAt + 1); // (code, createdAt) must be new
    const next = {
      ...state,
      createdAt,
      recorded: false,
      ready: [false, false],
      match: startMatch(newMatch(buildCards(state.settings.bands, state.settings.seconds), state.settings.seconds, state.settings.mode), now),
      cleanupAt: null,
    };
    await this.attempt(() => createRematch(this.env.DB, { code: state.code, lang: state.lang, settings: state.settings, hostSub: state.subs[0] }, createdAt));
    await this.save(next);
    this.tellBoth(() => messages.start(next.match, now));
  }

  // A player's last connection closed. Someone who is not here cannot be ready, so tell the other player.
  async webSocketClose(ws) {
    try {
      ws.close(); // finish the closing handshake
    } catch {
      // already closed
    }
    const state = await this.load();
    if (!state || (state.match.phase !== "waiting" && state.match.phase !== "finished")) return;
    const attachment = ws.deserializeAttachment();
    if (!attachment) return;
    const { seat } = attachment;
    const stillHere = this.ctx.getWebSockets(String(seat)).some(other => other !== ws);
    if (stillHere || !readyOf(state)[seat - 1]) return;
    const next = setReady(state, seat, false);
    await this.save(next);
    this.tellReady(next);
  }

  tellReady(state) {
    this.tell(1, () => messages.ready(state, 1));
    this.tell(2, () => messages.ready(state, 2));
  }

  // Time has passed: the race, or sudden death, or the waiting, or the post-match wait may be over.
  async alarm() {
    const state = await this.load();
    if (!state) return;
    const now = Date.now();
    const { match } = state;

    if (match.phase === "finished") {
      if (state.cleanupAt !== null && now >= state.cleanupAt) {
        if (!state.recorded) await this.record(state); // one last try if the first write failed
        return this.cleanUp("The match is over.");
      }
    } else if (match.phase === "waiting") {
      if (now >= state.expiresAt) {
        await this.attempt(() => expireGame(this.env.DB, gameKey(state), Math.floor(now / 1000)));
        return this.cleanUp("Nobody joined this match, so it expired.");
      }
    } else {
      const after = timeUp(match, now);
      if (after !== match) {
        const next = { ...state, match: after, cleanupAt: after.phase === "finished" ? now + CLEAN_UP_AFTER_MS : null };
        await this.save(next);
        if (after.phase === "sudden_death") this.tellBoth(() => messages.overtime(after, now));
        if (after.phase === "finished") {
          this.announceEnd(after);
          await this.record(next);
        }
        return;
      }
    }
    await this.save(state); // not due yet: set the alarm again
  }

  // ---- helpers ----

  load() {
    return this.ctx.storage.get("state");
  }

  // Saves the state and points the alarm at whatever is due next.
  async save(state) {
    await this.ctx.storage.put("state", state);
    const due = state.cleanupAt ?? nextDeadline(state.match) ?? state.expiresAt;
    await this.ctx.storage.setAlarm(due);
  }

  // Writes the finished match's result to the games table. -> whether it was written. The players have already
  // been told the result, so a database problem must never get in their way: it is logged, and tried once more when
  // the match is cleaned up.
  async record(state) {
    const written = await this.attempt(() => completeGame(this.env.DB, { ...gameKey(state), match: state.match }, Math.floor(Date.now() / 1000)));
    if (written === undefined) return false;
    await this.save({ ...state, recorded: true });
    await this.tellHistory(state); // the record now includes this game
    return true;
  }

  // Tells the players (both, or just `seat`) their record against each other. Only a nicety: if the lookup fails the
  // screens simply keep what they had.
  async tellHistory(state, seat) {
    const record = await this.attempt(() => headToHead(this.env.DB, state.subs[0], state.subs[1], state.lang));
    if (!record) return;
    for (const which of seat ? [seat] : [1, 2]) this.tell(which, () => messages.history(record, which));
  }

  // Runs a database write; -> its result, or undefined (after logging) if it failed.
  async attempt(write) {
    try {
      return await write();
    } catch (err) {
      console.error("games table write failed", err);
      return undefined;
    }
  }

  // Close every connection and forget the match. `why` is sent to the players as an error message; null closes
  // without one (the players already have the result on screen, and a message would replace it).
  async cleanUp(why) {
    for (const ws of this.ctx.getWebSockets()) {
      if (why) sendIfOpen(ws, messages.error(why));
      ws.close(1000, why ?? "The match is over.");
    }
    await this.ctx.storage.deleteAlarm();
    await this.ctx.storage.deleteAll();
  }

  // Accepts the socket just long enough to say why the person cannot play, then closes it.
  turnAway(client, server, why, extra) {
    server.accept();
    server.send(JSON.stringify(messages.error(why, extra)));
    server.close(4003, why);
    return new Response(null, { status: 101, webSocket: client });
  }

  connected(seat) {
    return this.ctx.getWebSockets(String(seat)).length > 0;
  }

  // Sends the message `make()` builds to every connection of one seat (a player may have two tabs open).
  tell(seat, make) {
    for (const ws of this.ctx.getWebSockets(String(seat))) sendIfOpen(ws, make());
  }

  tellBoth(make) {
    this.tell(1, make);
    this.tell(2, make);
  }

  announceEnd(match) {
    this.tell(1, () => messages.end(match, 1));
    this.tell(2, () => messages.end(match, 2));
  }
}
