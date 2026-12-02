// Input validation. Pure functions that throw HttpError, so they are easy to unit test.

import { LANGS, PILES, VERB_PATTERN, MAX_IMPORT_ENTRIES } from "./config.js";
import { HttpError } from "./http.js";

export function parseLang(value) {
  if (!LANGS.includes(value)) throw new HttpError(404, `Unknown language "${value}".`);
  return value;
}

// A verb that is already plain text (e.g. a key from a JSON body).
function checkVerb(verb) {
  if (!VERB_PATTERN.test(verb)) throw new HttpError(400, "Invalid verb.");
  return verb;
}

// A verb taken from a URL path, so it may still be percent-encoded (e.g. "%C3%AAtre").
export function parseVerb(value) {
  try {
    return checkVerb(decodeURIComponent(value));
  } catch (err) {
    if (err instanceof HttpError) throw err;
    throw new HttpError(400, "Verb is not valid URL encoding.");
  }
}

export function parsePile(value) {
  if (!PILES.includes(value)) throw new HttpError(400, `pile must be one of: ${PILES.join(", ")}.`);
  return value;
}

// Body for the import endpoint: { "piles": { "être": "always", ... } }
export function parseImportBody(body) {
  const piles = body?.piles;
  if (!piles || typeof piles !== "object" || Array.isArray(piles)) {
    throw new HttpError(400, 'Body must look like { "piles": { "<verb>": "<pile>" } }.');
  }
  const entries = Object.entries(piles);
  if (entries.length > MAX_IMPORT_ENTRIES) throw new HttpError(413, `At most ${MAX_IMPORT_ENTRIES} piles per import.`);
  return entries.map(([verb, pile]) => [checkVerb(verb), parsePile(pile)]);
}
