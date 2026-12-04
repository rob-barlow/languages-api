// Identifies the caller from the session cookie issued by the separate `auth` service.
//
// The cookie is a JWT signed with the auth service's private key. We verify it with the matching
// public key (its JWKS endpoint), so no call to the auth service is made per request and this API
// could never forge a session itself.

import { createRemoteJWKSet, jwtVerify } from "jose";
import { SESSION_COOKIE } from "./config.js";

let jwks; // cached per isolate; jose also caches the fetched keys
const keySet = env => (jwks ||= createRemoteJWKSet(new URL("/.well-known/jwks.json", env.AUTH_URL)));

function readCookie(request, name) {
  for (const part of (request.headers.get("Cookie") || "").split(";")) {
    const i = part.indexOf("=");
    if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return null;
}

// Returns { sub, name, picture } for a valid session, or null. `sub` is the stable user id (Google's, or `email:<uuid>`).
export async function authenticate(request, env) {
  const token = readCookie(request, SESSION_COOKIE);
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, keySet(env), {
      issuer: new URL(env.AUTH_URL).origin,
      algorithms: ["ES256"],
    });
    // The auth service also signs short-lived login-attempt tokens; only "session" ones count here.
    if (payload.use !== "session" || typeof payload.sub !== "string") return null;
    return { sub: payload.sub, name: payload.name ?? null, picture: payload.picture ?? null };
  } catch {
    return null; // bad signature, expired, wrong issuer, ...
  }
}
