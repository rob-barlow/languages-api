// The route table: the one place to see every endpoint the API has.
//
// Add an endpoint by writing a handler in routes/ and adding one line here.
// Routes require a signed-in user unless marked { public: true } (the handler then gets user = null for visitors).

import { json } from "./http.js";
import * as answers from "./routes/answers.js";
import * as games from "./routes/games.js";
import * as history from "./routes/history.js";
import * as piles from "./routes/piles.js";
import * as profile from "./routes/profile.js";
import * as reports from "./routes/reports.js";
import * as scoreboard from "./routes/scoreboard.js";

const route = (method, pathname, handler, { public: isPublic = false } = {}) => ({
  method,
  pattern: new URLPattern({ pathname }),
  handler,
  public: isPublic,
});

const routes = [
  route("GET", "/health", () => json({ ok: true }), { public: true }),

  route("GET", "/languages/:lang/piles", piles.list),
  route("DELETE", "/languages/:lang/piles", piles.clear),
  route("POST", "/languages/:lang/piles/import", piles.importFromBrowser),
  route("PUT", "/languages/:lang/piles/:verb", piles.set),
  route("DELETE", "/languages/:lang/piles/:verb", piles.remove),

  route("POST", "/languages/:lang/answers", answers.record),
  route("GET", "/languages/:lang/score", answers.score),
  route("POST", "/languages/:lang/answers/import", answers.importPoints),

  route("GET", "/languages/:lang/history", history.get),
  route("POST", "/languages/:lang/history/import", history.importLocal),
  route("PUT", "/languages/:lang/claims/:verb", history.claim),
  route("DELETE", "/languages/:lang/claims/:verb", history.unclaim),

  route("POST", "/languages/:lang/reports", reports.create),

  route("POST", "/languages/:lang/games", games.create),
  route("GET", "/games/:code", games.find),
  route("DELETE", "/games/:code", games.cancel), // the host closes their own match before anyone has joined
  route("GET", "/games/:code/ws", games.socket), // a WebSocket upgrade; checks the Origin itself

  route("GET", "/scoreboard", scoreboard.board, { public: true }), // anyone can look; signed-in callers also see "you"
  route("GET", "/me/profile", profile.get),
  route("PUT", "/me/profile", profile.put),
];

// -> { route, params } | { methodNotAllowed: true } | null
export function matchRoute(method, pathname) {
  let pathMatched = false;
  for (const r of routes) {
    const match = r.pattern.exec({ pathname });
    if (!match) continue;
    pathMatched = true;
    if (r.method === method) return { route: r, params: match.pathname.groups };
  }
  return pathMatched ? { methodNotAllowed: true } : null;
}
