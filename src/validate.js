// Input validation. Pure functions that throw HttpError, so they are easy to unit test.

import {
  LANGS, PILES, VERB_PATTERN, MAX_IMPORT_ENTRIES, MODES, DIRS, FORMATS, TENSE_PATTERN, PERIODS,
  DISPLAY_NAME_MIN, DISPLAY_NAME_MAX, DISPLAY_NAME_PATTERN, MAX_IMPORT_REQUEST_POINTS, GAME,
  MAX_REPORTED_ANSWER_LENGTH, PERSON_COUNT, VERB_COUNT, CONJUGATION_LANGS,
} from "./config.js";
import { HttpError } from "./http.js";

export function parseLang(value) {
  if (!LANGS.includes(value)) throw new HttpError(404, `Unknown language "${value}".`);
  return value;
}

// A language with no conjugation data (Hindi) has no conjugation questions: refuse an answer or report claiming one.
export function requireConjugation(lang, mode) {
  if (mode === "conj" && !CONJUGATION_LANGS.includes(lang)) throw new HttpError(400, `${lang} has no conjugation questions.`);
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

// Body for POST /answers: { verb, mode, dir?, tense?, format?, correct, correction? }
//   meaning questions need `dir` (and must not have `tense`); conjugation questions need `tense` (and no `dir`).
//   `format` is 'typed' (the default) or 'choice' (picked from options); only meaning questions can be 'choice'.
// Returns a clean { verb, mode, dir, tense, format, correct } with null for the field that does not apply.
export function parseAnswerBody(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new HttpError(400, "Body must be a JSON object.");
  const { verb, mode, dir, tense, correct } = body;
  const format = body.format === undefined ? "typed" : body.format;

  if (typeof verb !== "string") throw new HttpError(400, "verb is required.");
  checkVerb(verb);
  if (!MODES.includes(mode)) throw new HttpError(400, `mode must be one of: ${MODES.join(", ")}.`);
  if (!FORMATS.includes(format)) throw new HttpError(400, `format must be one of: ${FORMATS.join(", ")}.`);
  if (typeof correct !== "boolean") throw new HttpError(400, "correct must be true or false.");

  if (mode === "meaning") {
    if (!DIRS.includes(dir)) throw new HttpError(400, `dir must be one of: ${DIRS.join(", ")}.`);
    if (tense !== undefined) throw new HttpError(400, "tense only applies to conjugation answers.");
    return { verb, mode, dir, tense: null, format, correct };
  }
  if (format !== "typed") throw new HttpError(400, "format only applies to meaning answers.");
  if (typeof tense !== "string" || !TENSE_PATTERN.test(tense)) throw new HttpError(400, "tense is required for conjugation answers.");
  if (dir !== undefined) throw new HttpError(400, "dir only applies to meaning answers.");
  return { verb, mode, dir: null, tense, format: "typed", correct };
}

// Body for POST /reports: { verb, mode, dir? | tense + person, typed }. Returns a clean
// { verb, mode, dir, tense, person, typed } with null for the fields that do not apply. `typed` is stored the way the
// front end compares answers (lower case, straight apostrophes, single spaces, trimmed), so the same answer typed
// differently is the same report.
export function parseReportBody(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new HttpError(400, "Body must be a JSON object.");
  const { verb, mode, dir, tense, person, typed } = body;

  if (typeof verb !== "string") throw new HttpError(400, "verb is required.");
  checkVerb(verb);
  if (!MODES.includes(mode)) throw new HttpError(400, `mode must be one of: ${MODES.join(", ")}.`);
  if (typeof typed !== "string") throw new HttpError(400, "typed is required.");
  const clean = typed.toLowerCase().replace(/[’`]/g, "'").replace(/\s+/g, " ").trim();
  if (!clean) throw new HttpError(400, "typed must not be empty.");
  if (clean.length > MAX_REPORTED_ANSWER_LENGTH) throw new HttpError(400, `typed must be at most ${MAX_REPORTED_ANSWER_LENGTH} characters.`);
  if (/\p{C}/u.test(clean)) throw new HttpError(400, "typed must be plain text.");

  if (mode === "meaning") {
    if (!DIRS.includes(dir)) throw new HttpError(400, `dir must be one of: ${DIRS.join(", ")}.`);
    if (tense != null || person != null) throw new HttpError(400, "tense and person only apply to conjugation answers.");
    return { verb, mode, dir, tense: null, person: null, typed: clean };
  }
  if (typeof tense !== "string" || !TENSE_PATTERN.test(tense)) throw new HttpError(400, "tense is required for conjugation answers.");
  if (!Number.isInteger(person) || person < 0 || person >= PERSON_COUNT) throw new HttpError(400, `person must be a whole number from 0 to ${PERSON_COUNT - 1}.`);
  if (dir != null) throw new HttpError(400, "dir only applies to meaning answers.");
  return { verb, mode, dir: null, tense, person, typed: clean };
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
  const problems = displayNameProblems(displayName);
  if (problems.length > 0) throw new HttpError(400, problems.join(" "), problems);
  return { displayName, public: body.public };
}

// Everything wrong with a (trimmed) display name, one sentence each, so a person can fix it all in one go.
// Empty list = fine. These are shown to people, so they are written in plain words.
export function displayNameProblems(name) {
  if (name.length === 0) return ["Display name is required."];

  const problems = [];
  if (name.length < DISPLAY_NAME_MIN || name.length > DISPLAY_NAME_MAX) {
    problems.push(`Display name must be between ${DISPLAY_NAME_MIN} and ${DISPLAY_NAME_MAX} characters (yours is ${name.length}).`);
  }

  const badCharacters = [...new Set([...name].filter(char => !/[\p{L}\p{N}_ -]/u.test(char)))];
  if (badCharacters.length > 0) {
    const shown = badCharacters.slice(0, 5).join(" ");
    problems.push(`Display name can't contain ${shown}. The only special characters allowed are underscores (_) and dashes (-).`);
  } else if (!DISPLAY_NAME_PATTERN.test(name)) {
    problems.push("Display name can't have two spaces in a row.");
  }
  return problems;
}

// Body for POST /languages/:lang/games: { bands?, dir?, seconds?, mode?, tenses? }, where mode is 'meaning' (the default),
// 'conj' or 'both' and tenses lists the tense keys to ask about when conjugating ([] = all), and seconds is how long the race lasts (one of
// GAME.TIMES; default 30), dir is 'fr-en' (the default: the language into
// English) or 'en-fr' (English into the language), and bands is a non-empty list of the verb bands to use, each
// named by its last rank (100, 300, 500 or 1000: 1-100, 101-300, ...); default [100, 300]. The older { maxRank }
// ("the top N") is still understood so a site that has not been redeployed keeps working.
//
// With `lang`, the settings must also make sense for that language: only bands it has verbs for (a language with 100
// verbs has no 101-300), a default that fits, and no conjugation if it has none. Without `lang` any language is assumed.
export function parseGameSettings(body, lang) {
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new HttpError(400, "Body must be a JSON object.");
  const available = lang === undefined ? GAME.BANDS : GAME.BANDS.filter(to => to <= VERB_COUNT[lang]);
  let bands = body.bands;
  if (bands === undefined && body.maxRank !== undefined) {
    if (!GAME.BANDS.includes(body.maxRank)) throw new HttpError(400, `maxRank must be one of: ${GAME.BANDS.join(", ")}.`);
    bands = GAME.BANDS.filter(to => to <= body.maxRank);
  }
  if (bands === undefined) bands = GAME.DEFAULT_BANDS.filter(to => available.includes(to)).length ? GAME.DEFAULT_BANDS.filter(to => available.includes(to)) : [available[0]];
  if (!Array.isArray(bands) || bands.length === 0 || !bands.every(to => available.includes(to))) {
    throw new HttpError(400, `bands must be a list of one or more of: ${available.join(", ")}.`);
  }
  const dir = body.dir === undefined ? GAME.DEFAULT_DIR : body.dir;
  if (!GAME.DIRS.includes(dir)) throw new HttpError(400, `dir must be one of: ${GAME.DIRS.join(", ")}.`);
  const seconds = body.seconds === undefined ? GAME.DEFAULT_SECONDS : body.seconds;
  if (!GAME.TIMES.some(t => t.seconds === seconds)) {
    throw new HttpError(400, `seconds must be one of: ${GAME.TIMES.map(t => t.seconds).join(", ")}.`);
  }
  const mode = body.mode === undefined ? GAME.DEFAULT_MODE : body.mode;
  if (!GAME.MODES.includes(mode)) throw new HttpError(400, `mode must be one of: ${GAME.MODES.join(", ")}.`);
  if (lang !== undefined) requireConjugation(lang, mode === "both" ? "conj" : mode);
  // The tenses to ask about; [] means all of the language's. Only the shape is checked here (see GAME.MODES).
  const tenses = body.tenses === undefined ? [] : body.tenses;
  if (
    !Array.isArray(tenses) ||
    tenses.length > GAME.MAX_TENSES ||
    !tenses.every(key => typeof key === "string" && TENSE_PATTERN.test(key))
  ) {
    throw new HttpError(400, `tenses must be a list of up to ${GAME.MAX_TENSES} tense keys such as "present".`);
  }
  return { bands: GAME.BANDS.filter(to => bands.includes(to)), dir, seconds, mode, tenses: [...new Set(tenses)] }; // bands sorted, no repeats
}

// Body for POST /answers/import: { points } (a whole number; the cap is applied by the caller).
export function parseImportPoints(body) {
  const points = body?.points;
  if (!Number.isInteger(points) || points < 0 || points > MAX_IMPORT_REQUEST_POINTS) {
    throw new HttpError(400, `points must be a whole number from 0 to ${MAX_IMPORT_REQUEST_POINTS}.`);
  }
  return points;
}
