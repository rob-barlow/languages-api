// Entry point. Reading order for newcomers:
//   index.js (this file) -> router.js (which endpoints exist) -> routes/ (handlers) -> db/ (SQL)
//
// Every request goes through the same pipeline:
//   preflight? -> find route -> authenticate (required unless the route is public) -> CSRF check (writes only)
//   -> handler -> add CORS headers
// and any HttpError thrown on the way becomes a JSON error response.

import { authenticate } from "./auth.js";
import { corsHeaders, preflight, requireAllowedOrigin } from "./cors.js";
import { HttpError, json } from "./http.js";
import { matchRoute } from "./router.js";

// Cloudflare finds the Durable Object class through the Worker's exports.
export { Match } from "./game/match.js";

const READ_METHODS = ["GET", "HEAD"];

async function handle(request, env) {
  const url = new URL(request.url);

  const match = matchRoute(request.method, url.pathname);
  if (!match) throw new HttpError(404, "Not found.");
  if (match.methodNotAllowed) throw new HttpError(405, "Method not allowed.");
  const { route, params } = match;

  // Public routes (the scoreboard) still learn who is calling, if anyone, so they can say "you".
  const user = await authenticate(request, env);
  if (!route.public && !user) throw new HttpError(401, "Not signed in.");
  if (!READ_METHODS.includes(request.method)) requireAllowedOrigin(env, request);

  return route.handler({ request, env, params, user });
}

export default {
  async fetch(request, env) {
    if (request.method === "OPTIONS") return preflight(env, request);

    let response;
    try {
      response = await handle(request, env);
    } catch (err) {
      if (err instanceof HttpError) {
        response = json({ error: err.message, ...(err.errors && { errors: err.errors }) }, err.status);
      } else {
        console.error(err); // visible in `wrangler tail` / the dashboard logs
        response = json({ error: "Internal error." }, 500);
      }
    }

    // A WebSocket upgrade (101) comes straight from the Durable Object and its headers cannot be changed; CORS
    // does not apply to WebSockets anyway (the Origin was checked in routes/games.js).
    if (response.status === 101) return response;

    for (const [name, value] of Object.entries(corsHeaders(env, request.headers.get("Origin")))) {
      response.headers.set(name, value);
    }
    return response;
  },
};
