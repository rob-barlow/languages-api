// Handlers for the knowledge feature: the history digest, "I already know this" claims, and the one-off history
// upload at first sign-in (decision 0011). `ctx` is { request, env, params, user } (see router.js).

import { HttpError, json, readJson } from "../http.js";
import { parseHistoryImport, parseLang, parseVerb } from "../validate.js";
import * as history from "../db/history.js";

const today = () => new Date().toISOString().slice(0, 10);

// GET /languages/:lang/history  ->  { digest: [{ verb, tier, day, right, wrong }], claims: [{ verb, day }] }
// Everything the browser needs to work out how well each verb is known. Days are UTC days.
export async function get({ env, params, user }) {
  const lang = parseLang(params.lang);
  const [digest, claims] = await Promise.all([history.digest(env.DB, user.sub, lang), history.listClaims(env.DB, user.sub, lang)]);
  return json({ digest, claims });
}

// PUT /languages/:lang/claims/:verb  ->  { verb, day }: "I already know this", dated today (the server's day, never the
// browser's). A repeat keeps the first date.
export async function claim({ env, params, user }) {
  const lang = parseLang(params.lang);
  const verb = parseVerb(params.verb);
  return json(await history.setClaim(env.DB, user, lang, verb, today(), Math.floor(Date.now() / 1000)));
}

// DELETE /languages/:lang/claims/:verb  (undo; the level falls back to what the answers show)
export async function unclaim({ env, params, user }) {
  await history.deleteClaim(env.DB, user.sub, parseLang(params.lang), parseVerb(params.verb));
  return json({ ok: true });
}

// POST /languages/:lang/history/import   body { rows: [{ verb, tier, day, right, wrong }], claims?: [{ verb, day }] }
//   ->  { imported, claims }: how many rows and claims were stored.
// One-off: a signed-out player's local history is added to their account, once per language (409 after that).
export async function importLocal({ request, env, params, user }) {
  const lang = parseLang(params.lang);
  const data = parseHistoryImport(await readJson(request), today());
  try {
    const stored = await history.importHistory(env.DB, user, lang, data, Math.floor(Date.now() / 1000));
    return json({ imported: stored.rows, claims: stored.claims });
  } catch (err) {
    if (err instanceof history.AlreadyImportedError) throw new HttpError(409, "History was already imported for this language.");
    throw err;
  }
}
