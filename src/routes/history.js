// Handlers for the knowledge feature: the history digest, "I already know this" claims, and the one-off history
// upload at first sign-in (decision 0011). Each is about one deck, named by `?deck=` (or in the import body) and
// verbs when it is not. `ctx` is { request, env, params, user } (see router.js).

import { HttpError, json, readJson } from "../http.js";
import { parseDeck, parseHistoryImport, parseItem, parseLang, requireDeck } from "../validate.js";
import * as history from "../db/history.js";

const today = () => new Date().toISOString().slice(0, 10);

// The deck and language a request is about, checked together: `?deck=` and the language in the path.
function deckOf(request, params) {
  const lang = parseLang(params.lang);
  const deck = parseDeck(new URL(request.url).searchParams.get("deck"));
  requireDeck(lang, deck, "meaning");
  return { lang, deck };
}

// Until browsers older than decks are gone, an item is also sent as `verb`, the name they read it by.
// TODO: remove this and the `verb` fallback in validate.js once every site sends `item`.
const withLegacyVerb = row => ({ ...row, verb: row.item });

// GET /languages/:lang/history?deck=  ->  { digest: [{ item, tier, day, right, wrong }], claims: [{ item, day }] }
// Everything the browser needs to work out how well each item of the deck is known. Days are UTC days.
export async function get({ request, env, params, user }) {
  const { lang, deck } = deckOf(request, params);
  const [digest, claims] = await Promise.all([
    history.digest(env.DB, user.sub, lang, deck),
    history.listClaims(env.DB, user.sub, lang, deck),
  ]);
  return json({ digest: digest.map(withLegacyVerb), claims: claims.map(withLegacyVerb) });
}

// PUT /languages/:lang/claims/:item?deck=  ->  { item, day }: "I already know this", dated today (the server's day,
// never the browser's). A repeat keeps the first date.
export async function claim({ request, env, params, user }) {
  const { lang, deck } = deckOf(request, params);
  const item = parseItem(params.item);
  return json(withLegacyVerb(await history.setClaim(env.DB, user, lang, deck, item, today(), Math.floor(Date.now() / 1000))));
}

// DELETE /languages/:lang/claims/:item?deck=  (undo; the level falls back to what the answers show)
export async function unclaim({ request, env, params, user }) {
  const { lang, deck } = deckOf(request, params);
  await history.deleteClaim(env.DB, user.sub, lang, deck, parseItem(params.item));
  return json({ ok: true });
}

// POST /languages/:lang/history/import   body { deck?, rows: [{ item, tier, day, right, wrong }], claims?: [{ item, day }] }
//   ->  { imported, claims }: how many rows and claims were stored.
// One-off: a signed-out player's local history of one deck is added to their account, once per language and deck
// (409 after that).
export async function importLocal({ request, env, params, user }) {
  const lang = parseLang(params.lang);
  const { deck, ...data } = parseHistoryImport(await readJson(request), today());
  requireDeck(lang, deck, "meaning");
  try {
    const stored = await history.importHistory(env.DB, user, lang, deck, data, Math.floor(Date.now() / 1000));
    return json({ imported: stored.rows, claims: stored.claims });
  } catch (err) {
    if (err instanceof history.AlreadyImportedError) throw new HttpError(409, "History was already imported for this language and deck.");
    throw err;
  }
}
