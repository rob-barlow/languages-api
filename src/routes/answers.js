// Handlers for answers and the signed-in user's own score. `ctx` is { request, env, params, user } (see router.js).

import { HttpError, json, readJson } from "../http.js";
import { limitMessage, pointsFor } from "../points.js";
import { parseAnswerBody, parseLang } from "../validate.js";
import * as answers from "../db/answers.js";

const nowSeconds = () => Math.floor(Date.now() / 1000);

// POST /languages/:lang/answers   body { verb, mode, dir? | tense?, correct }  ->  { awarded, total }
// The browser says what was answered and whether it was right; the points are decided here.
export async function record({ request, env, params, user }) {
  const lang = parseLang(params.lang);
  const answer = parseAnswerBody(await readJson(request));
  const now = nowSeconds();

  const message = limitMessage(await answers.countRecent(env.DB, user.sub, now));
  if (message) throw new HttpError(429, message);

  const awarded = pointsFor(answer);
  const total = await answers.recordAnswer(env.DB, user, lang, answer, awarded, now);
  return json({ awarded, total });
}

// GET /languages/:lang/score  ->  { total, week }
export async function score({ env, params, user }) {
  const lang = parseLang(params.lang);
  return json(await answers.getScore(env.DB, user.sub, lang, nowSeconds()));
}
