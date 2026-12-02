// Entry point. Reading order for newcomers:
//   index.js (this file) -> router.js (which endpoints exist) -> routes/ (handlers) -> db/ (SQL)
//
// Every request goes through the same pipeline:
//   preflight? -> find route -> authenticate -> CSRF check (writes only) -> handler -> add CORS headers
// and any HttpError thrown on the way becomes a JSON error response.

import { authenticate } from "./auth.js";
import { corsHeaders, preflight, requireAllowedOrigin } from "./cors.js";
import { HttpError, json } from "./http.js";
import { matchRoute } from "./router.js";

const READ_METHODS = ["GET", "HEAD"];

async function handle(request, env) {
  const url = new URL(request.url);

  const match = matchRoute(request.method, url.pathname);
  if (!match) throw new HttpError(404, "Not found.");
  if (match.methodNotAllowed) throw new HttpError(405, "Method not allowed.");
  const { route, params } = match;

  let user = null;
  if (!route.public) {
    user = await authenticate(request, env);
    if (!user) throw new HttpError(401, "Not signed in.");
  }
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
        response = json({ error: err.message }, err.status);
      } else {
        console.error(err); // visible in `wrangler tail` / the dashboard logs
        response = json({ error: "Internal error." }, 500);
      }
    }

    for (const [name, value] of Object.entries(corsHeaders(env, request.headers.get("Origin")))) {
      response.headers.set(name, value);
    }
    return response;
  },
};
