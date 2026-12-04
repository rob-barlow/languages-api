// Input validation. Pure functions that throw HttpError, so they are easy to unit test.

import {
  LANGS, PILES, VERB_PATTERN, MAX_IMPORT_ENTRIES, MODES, DIRS, TENSE_PATTERN, PERIODS,
  DISPLAY_NAME_MIN, DISPLAY_NAME_MAX, DISPLAY_NAME_PATTERN, MAX_IMPORT_REQUEST_POINTS,
} from "./config.js";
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

// Body for POST /answers: { verb, mode, dir?, tense?, correct, correction? }
//   meaning questions need `dir` (and must not have `tense`); conjugation questions need `tense` (and no `dir`).
// Returns a clean { verb, mode, dir, tense, correct } with null for the field that does not apply.
export function parseAnswerBody(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new HttpError(400, "Body must be a JSON object.");
  const { verb, mode, dir, tense, correct } = body;

  if (typeof verb !== "string") throw new HttpError(400, "verb is required.");
  checkVerb(verb);
  if (!MODES.includes(mode)) throw new HttpError(400, `mode must be one of: ${MODES.join(", ")}.`);
  if (typeof correct !== "boolean") throw new HttpError(400, "correct must be true or false.");

  if (mode === "meaning") {
    if (!DIRS.includes(dir)) throw new HttpError(400, `dir must be one of: ${DIRS.join(", ")}.`);
    if (tense !== undefined) throw new HttpError(400, "tense only applies to conjugation answers.");
    return { verb, mode, dir, tense: null, correct };
  }
  if (typeof tense !== "string" || !TENSE_PATTERN.test(tense)) throw new HttpError(400, "tense is required for conjugation answers.");
  if (dir !== undefined) throw new HttpError(400, "dir only applies to meaning answers.");
  return { verb, mode, dir: null, tense, correct };
}

// Query string for GET /scoreboard: ?lang=fr|it|es|all&period=all|week (both optional).
export function parseBoardQuery(searchParams) {
  const lang = searchParams.get("lang") ?? "all";
  const period = searchParams.get("period") ?? "all";
  if (lang !== "all") parseLang(lang);
  if (!PERIODS.includes(period)) throw new HttpError(400, `period must be one of: ${PERIODS.join(", ")}.`);
  return { lang, period };
}

// Body for PUT /me/profile: { displayName, public }. Returns the name trimmed.
export function parseProfileBody(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new HttpError(400, "Body must be a JSON object.");
  if (typeof body.public !== "boolean") throw new HttpError(400, "public must be true or false.");
  const displayName = typeof body.displayName === "string" ? body.displayName.trim() : "";
  if (displayName.length < DISPLAY_NAME_MIN || displayName.length > DISPLAY_NAME_MAX || !DISPLAY_NAME_PATTERN.test(displayName)) {
    throw new HttpError(400, `displayName must be ${DISPLAY_NAME_MIN}-${DISPLAY_NAME_MAX} characters: letters, digits, spaces, "_" or "-".`);
  }
  return { displayName, public: body.public };
}

// Body for POST /answers/import: { points } (a whole number; the cap is applied by the caller).
export function parseImportPoints(body) {
  const points = body?.points;
  if (!Number.isInteger(points) || points < 0 || points > MAX_IMPORT_REQUEST_POINTS) {
    throw new HttpError(400, `points must be a whole number from 0 to ${MAX_IMPORT_REQUEST_POINTS}.`);
  }
  return points;
}
