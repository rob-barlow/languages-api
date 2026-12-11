// Handlers for the 1v1 race. The match itself lives in the `Match` Durable Object (game/match.js);
// these only check who is asking and hand over. `ctx` is { request, env, params, user } (see router.js).

import { requireAllowedOrigin } from "../cors.js";
import { createGame, expireGame, openGamesOf } from "../db/games.js";
import { getProfile } from "../db/profiles.js";
import { upsertUser } from "../db/users.js";
import { cleanCode, generateCode } from "../game/lobby.js";
import { HttpError, json, readJson } from "../http.js";
import { parseGameSettings, parseLang } from "../validate.js";

const matchFor = (env, code) => env.MATCH.get(env.MATCH.idFromName(code));

// The name other players see: the scoreboard display name, but only if the player chose to share it
// (decision 0003). Never the account name or email.
async function sharedName(env, user) {
  const profile = await getProfile(env.DB, user.sub);
  return profile.public ? profile.displayName : null;
}

// POST /languages/:lang/games   body { bands?, dir? }  ->  { code }
// Creates a match with the caller as host. Share the code (inside a link) with the opponent.
export async function create({ request, env, params, user }) {
  const lang = parseLang(params.lang);
  const settings = parseGameSettings(await readJson(request), lang);
  const hostName = await sharedName(env, user);

  // A code that is already in use refuses to be set up again, so just try another. Once the match exists it gets
  // its row in the games table (the Durable Object completes that row when the match ends).
  const createdAt = Math.floor(Date.now() / 1000);
  for (let attempt = 0; attempt < 5; attempt++) {
    const code = generateCode();
    if (await matchFor(env, code).setup({ code, createdAt, lang, settings, hostSub: user.sub, hostName })) {
      await createGame(env.DB, user, { code, lang, settings }, createdAt);
      await cancelOtherMatches(env, user.sub, { code, createdAt });
      return json({ code });
    }
  }
  throw new HttpError(503, "Could not create a match. Please try again.");
}

// One unfinished match per host: starting a new one closes the others (so a host who left a tab open is never locked
// out). Done after the new match exists, and a problem here is only logged, so it can never stop the new match.
// Matches the host is only a guest in are not touched.
async function cancelOtherMatches(env, hostSub, keep) {
  try {
    const now = Math.floor(Date.now() / 1000);
    for (const old of await openGamesOf(env.DB, hostSub)) {
      if (old.code === keep.code && old.createdAt === keep.createdAt) continue;
      const guestSub = await matchFor(env, old.code).cancel(old.createdAt);
      await expireGame(env.DB, { ...old, guestSub }, now);
    }
  } catch (err) {
    console.error("cancelling the host's other matches failed", err);
  }
}

// DELETE /games/:code  ->  { ok: true }
// The host pressed Back to change the settings: closes their own match, but only while nobody has joined (409 once
// someone has: from then on it is a real match). Another player's code, or one that no longer exists, is a quiet
// { ok: true }: the outcome asked for already holds, and it tells nobody anything about other people's matches.
export async function cancel({ env, params, user }) {
  const code = cleanCode(params.code);
  const mine = code && (await openGamesOf(env.DB, user.sub)).find(game => game.code === code);
  if (mine) {
    if (!(await matchFor(env, code).withdraw(mine.createdAt))) throw new HttpError(409, "Someone has already joined this match.");
    await expireGame(env.DB, { ...mine, guestSub: null }, Math.floor(Date.now() / 1000));
  }
  return json({ ok: true });
}

// GET /games/:code  ->  { ok: true }, or 404 "Match not found."
// For the join box: it checks a typed code before opening the match. A signed-in player can already try any code by
// opening the socket, so this tells them nothing new.
export async function find({ env, params }) {
  const code = cleanCode(params.code);
  if (!code || !(await matchFor(env, code).exists())) throw new HttpError(404, "Match not found.");
  return json({ ok: true });
}

// GET /games/:code/ws   (a WebSocket upgrade)
// WebSockets are not covered by CORS, and the session cookie goes along with any page on the parent domain, so the
// Origin header is checked here before anything is opened (otherwise another site could play as a visitor).
export async function socket({ request, env, params, user }) {
  requireAllowedOrigin(env, request);
  if (request.headers.get("Upgrade") !== "websocket") throw new HttpError(426, "Expected a WebSocket connection.");
  const code = cleanCode(params.code);
  if (!code) throw new HttpError(404, "There is no such match.");

  // Whoever joins may turn out to be the guest, and the finished match's row points at the guest's user row.
  await env.DB.batch([upsertUser(env.DB, user)]);

  // Which language site the player is on (?lang=es). A match is for one language; the Durable Object turns away
  // someone on another site before seating them. Optional, so a client that does not say is simply not checked.
  const lang = new URL(request.url).searchParams.get("lang");
  if (lang !== null) parseLang(lang);

  // The Durable Object trusts these headers, so they are always set here, replacing whatever the browser sent,
  // and the cookie is not passed on.
  const headers = new Headers(request.headers);
  headers.delete("Cookie");
  headers.set("X-Player-Lang", lang ?? "");
  headers.set("X-Player-Sub", user.sub);
  headers.set("X-Player-Name", encodeURIComponent((await sharedName(env, user)) ?? ""));
  return matchFor(env, code).fetch(new Request(request, { headers }));
}
