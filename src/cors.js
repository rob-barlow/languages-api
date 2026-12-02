// CORS and origin checks. The front-end sites live on other subdomains, so browsers need
// explicit permission to send them credentialed requests to this API.
//
// ALLOWED_HOSTS (a var in wrangler.jsonc) is a comma-separated list. "fr.robdev.uk" allows that
// host and anything beneath it; "robdev.uk" would allow every subdomain.

import { HttpError } from "./http.js";

const METHODS = "GET, PUT, POST, DELETE, OPTIONS";

function hostAllowed(env, hostname) {
  return (env.ALLOWED_HOSTS || "")
    .split(",")
    .map(h => h.trim().toLowerCase())
    .filter(Boolean)
    .some(h => hostname === h || hostname.endsWith("." + h));
}

// True if `origin` (e.g. "https://fr.robdev.uk") is an allowed site. Plain http is only for localhost.
export function isAllowedOrigin(env, origin) {
  try {
    const u = new URL(origin);
    const local = u.hostname === "localhost" || u.hostname === "127.0.0.1";
    if (u.protocol !== "https:" && !(u.protocol === "http:" && local)) return false;
    return hostAllowed(env, u.hostname);
  } catch {
    return false;
  }
}

// Headers added to every response. Foreign origins get none, so the browser blocks them reading it.
export function corsHeaders(env, origin) {
  if (!origin || !isAllowedOrigin(env, origin)) return { Vary: "Origin" };
  return { "Access-Control-Allow-Origin": origin, "Access-Control-Allow-Credentials": "true", Vary: "Origin" };
}

// Answer the browser's preflight (OPTIONS) request that precedes PUT/POST/DELETE with JSON.
export function preflight(env, request) {
  const headers = {
    ...corsHeaders(env, request.headers.get("Origin")),
    "Access-Control-Allow-Methods": METHODS,
    "Access-Control-Allow-Headers": "Content-Type",
    "Access-Control-Max-Age": "86400",
  };
  return new Response(null, { status: 204, headers });
}

// CSRF defence for requests that change data. Cookies are shared across the whole parent domain,
// so a request merely carrying a valid cookie proves nothing; the browser-set Origin header does.
export function requireAllowedOrigin(env, request) {
  const origin = request.headers.get("Origin");
  if (!origin || !isAllowedOrigin(env, origin)) throw new HttpError(403, "Origin not allowed.");
}
