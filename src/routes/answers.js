// Handlers for answers and the signed-in user's own score. `ctx` is { request, env, params, user } (see router.js).

import { HttpError, json, readJson } from "../http.js";
import { MAX_IMPORTED_POINTS } from "../config.js";
import { applyDailyCardCap, limitMessage, pointsFor } from "../points.js";
import { parseAnswerBody, parseImportPoints, parseLang, requireDeck } from "../validate.js";
import * as answers from "../db/answers.js";

const nowSeconds = () => Math.floor(Date.now() / 1000);

// POST /languages/:lang/answers   body { deck?, item, mode, dir? | tense?, correct }  ->  { awarded, total }
// The browser says what was answered and whether it was right; the points are decided here.
export async function record({ request, env, params, user }) {
  const lang = parseLang(params.lang);
  const answer = parseAnswerBody(await readJson(request));
  requireDeck(lang, answer.deck, answer.mode);
  const now = nowSeconds();

  const message = limitMessage(await answers.countRecent(env.DB, user.sub, now));
  if (message) throw new HttpError(429, message);

  let awarded = pointsFor(answer);
  if (awarded > 0) awarded = applyDailyCardCap(awarded, await answers.countCardToday(env.DB, user.sub, lang, answer, now));
  const total = await answers.recordAnswer(env.DB, user, lang, answer, awarded, now);
  return json({ awarded, total });
}

// GET /languages/:lang/score  ->  { total, week }
export async function score({ env, params, user }) {
  const lang = parseLang(params.lang);
  return json(await answers.getScore(env.DB, user.sub, lang, nowSeconds()));
}

// POST /languages/:lang/answers/import   body { points }  ->  { imported, total }
// One-off: a signed-out player's browser total is added to their account, capped at MAX_IMPORTED_POINTS because
// the number cannot be verified (decision 0004). It counts for all-time only, and only once per language (409).
export async function importPoints({ request, env, params, user }) {
  const lang = parseLang(params.lang);
  const claimed = parseImportPoints(await readJson(request));
  const imported = Math.min(claimed, MAX_IMPORTED_POINTS);

  if (imported === 0) return json({ imported: 0, total: (await answers.getScore(env.DB, user.sub, lang, nowSeconds())).total });
  try {
    return json({ imported, total: await answers.recordImport(env.DB, user, lang, imported, nowSeconds()) });
  } catch (err) {
    if (err instanceof answers.AlreadyImportedError) throw new HttpError(409, "Points were already imported for this language.");
    throw err;
  }
}
