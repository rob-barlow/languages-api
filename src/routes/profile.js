// The signed-in user's public profile: the name and opt-in for the scoreboard (decision 0003).

import { HttpError, json, readJson } from "../http.js";
import { parseProfileBody } from "../validate.js";
import * as profiles from "../db/profiles.js";

// GET /me/profile  ->  { displayName, public }
export async function get({ env, user }) {
  return json(await profiles.getProfile(env.DB, user.sub));
}

// PUT /me/profile   body { displayName, public }  ->  the saved profile (409 if the name is taken)
export async function put({ request, env, user }) {
  const profile = parseProfileBody(await readJson(request));
  try {
    await profiles.saveProfile(env.DB, user, profile, Math.floor(Date.now() / 1000));
  } catch (err) {
    if (err instanceof profiles.NameTakenError) throw new HttpError(409, "That name is taken. Please choose another.");
    throw err;
  }
  return json(profile);
}
