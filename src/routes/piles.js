// Request handlers for /languages/:lang/piles. Each one: validate input, call the db layer,
// shape the response. `ctx` is { request, env, params, user } (see router.js).

import { json, readJson } from "../http.js";
import { parseLang, parseVerb, parsePile, parseImportBody } from "../validate.js";
import * as piles from "../db/piles.js";

// GET /languages/:lang/piles  ->  { piles: { "être": "always", ... } }
export async function list({ env, params, user }) {
  const lang = parseLang(params.lang);
  return json({ piles: await piles.listPiles(env.DB, user.sub, lang) });
}

// PUT /languages/:lang/piles/:verb   body { "pile": "always" }
export async function set({ request, env, params, user }) {
  const lang = parseLang(params.lang);
  const verb = parseVerb(params.verb);
  const { pile } = await readJson(request);
  await piles.setPile(env.DB, user, lang, verb, parsePile(pile));
  return json({ verb, pile });
}

// DELETE /languages/:lang/piles/:verb   (takes the verb out of whichever pile it is in)
export async function remove({ env, params, user }) {
  const lang = parseLang(params.lang);
  await piles.deletePile(env.DB, user.sub, lang, parseVerb(params.verb));
  return json({ ok: true });
}

// DELETE /languages/:lang/piles   (reset all progress for this language)
export async function clear({ env, params, user }) {
  await piles.clearPiles(env.DB, user.sub, parseLang(params.lang));
  return json({ ok: true });
}

// POST /languages/:lang/piles/import   body { "piles": { "être": "always", ... } }
export async function importFromBrowser({ request, env, params, user }) {
  const lang = parseLang(params.lang);
  const entries = parseImportBody(await readJson(request));
  const imported = await piles.importPiles(env.DB, user, lang, entries);
  return json({ imported, skipped: entries.length - imported });
}
