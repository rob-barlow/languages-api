// Input validation. Pure functions that throw HttpError, so they are easy to unit test.

import {
  LANGS, ITEM_PATTERN, DECKS, DEFAULT_DECK, LANG_DECKS, CONJUGATION_DECKS, MODES, DIRS, FORMATS, TENSE_PATTERN, PERIODS,
  DISPLAY_NAME_MIN, DISPLAY_NAME_MAX, DISPLAY_NAME_PATTERN, MAX_IMPORT_REQUEST_POINTS, GAME,
  MAX_REPORTED_ANSWER_LENGTH, PERSON_COUNT, VERB_COUNT, CONJUGATION_LANGS, HISTORY, HISTORY_TIERS,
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

// A request that names no deck is about verbs, as every request was before there were decks.
export function parseDeck(value) {
  if (value == null) return DEFAULT_DECK;
  if (!DECKS.includes(value)) throw new HttpError(400, `deck must be one of: ${DECKS.join(", ")}.`);
  return value;
}

// A language only has some decks, and only some decks have conjugation questions.
export function requireDeck(lang, deck, mode) {
  if (!LANG_DECKS[lang].includes(deck)) throw new HttpError(400, `${lang} has no ${deck} deck.`);
  if (mode === "conj" && !CONJUGATION_DECKS.includes(deck)) throw new HttpError(400, `The ${deck} deck has no conjugation questions.`);
  requireConjugation(lang, mode);
}

// An item key that is already plain text (e.g. a key from a JSON body).
function checkItem(item) {
  if (!ITEM_PATTERN.test(item)) throw new HttpError(400, "Invalid item.");
  return item;
}

// The item a JSON object is about. It is `item`; `verb` is what browsers called it before there were decks, and is
// still read, so a browser running older code keeps working.
function itemOf(object) {
  const item = object.item ?? object.verb;
  if (typeof item !== "string") throw new HttpError(400, "item is required.");
  return checkItem(item);
}

// An item key taken from a URL path, so it may still be percent-encoded (e.g. "%C3%AAtre").
export function parseItem(value) {
  try {
    return checkItem(decodeURIComponent(value));
  } catch (err) {
    if (err instanceof HttpError) throw err;
    throw new HttpError(400, "Item is not valid URL encoding.");
  }
}

// Body for POST /answers: { deck?, item, mode, dir?, tense?, format?, correct, correction? }
//   `correction: true` marks "Count as correct": a correct answer that cancels the player's wrong answer to the same card
//   (it is only valid together with correct: true).
//   meaning questions need `dir` (and must not have `tense`); conjugation questions need `tense` (and no `dir`).
//   `format` is 'typed' (the default) or 'choice' (picked from options); only meaning questions can be 'choice'.
// Returns a clean { deck, item, mode, dir, tense, format, correct, correction } with null for the field that does not apply.
export function parseAnswerBody(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new HttpError(400, "Body must be a JSON object.");
  const { mode, dir, tense, correct } = body;
  const format = body.format === undefined ? "typed" : body.format;
  const deck = parseDeck(body.deck);
  const item = itemOf(body);
  if (!MODES.includes(mode)) throw new HttpError(400, `mode must be one of: ${MODES.join(", ")}.`);
  if (!FORMATS.includes(format)) throw new HttpError(400, `format must be one of: ${FORMATS.join(", ")}.`);
  if (typeof correct !== "boolean") throw new HttpError(400, "correct must be true or false.");
  const correction = body.correction === undefined ? false : body.correction;
  if (typeof correction !== "boolean") throw new HttpError(400, "correction must be true or false.");
  if (correction && !correct) throw new HttpError(400, "correction only applies to a correct answer.");

  if (mode === "meaning") {
    if (!DIRS.includes(dir)) throw new HttpError(400, `dir must be one of: ${DIRS.join(", ")}.`);
    if (tense !== undefined) throw new HttpError(400, "tense only applies to conjugation answers.");
    return { deck, item, mode, dir, tense: null, format, correct, correction };
  }
  if (format !== "typed") throw new HttpError(400, "format only applies to meaning answers.");
  if (typeof tense !== "string" || !TENSE_PATTERN.test(tense)) throw new HttpError(400, "tense is required for conjugation answers.");
  if (dir !== undefined) throw new HttpError(400, "dir only applies to meaning answers.");
  return { deck, item, mode, dir: null, tense, format: "typed", correct, correction };
}

// Body for POST /reports: { deck?, item, mode, dir? | tense + person, typed }. Returns a clean
// { deck, item, mode, dir, tense, person, typed } with null for the fields that do not apply. `typed` is stored the way the
// front end compares answers (lower case, straight apostrophes, single spaces, trimmed), so the same answer typed
// differently is the same report.
export function parseReportBody(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new HttpError(400, "Body must be a JSON object.");
  const { mode, dir, tense, person, typed } = body;
  const deck = parseDeck(body.deck);
  const item = itemOf(body);
  if (!MODES.includes(mode)) throw new HttpError(400, `mode must be one of: ${MODES.join(", ")}.`);
  if (typeof typed !== "string") throw new HttpError(400, "typed is required.");
  const clean = typed.toLowerCase().replace(/[’`]/g, "'").replace(/\s+/g, " ").trim();
  if (!clean) throw new HttpError(400, "typed must not be empty.");
  if (clean.length > MAX_REPORTED_ANSWER_LENGTH) throw new HttpError(400, `typed must be at most ${MAX_REPORTED_ANSWER_LENGTH} characters.`);
  if (/\p{C}/u.test(clean)) throw new HttpError(400, "typed must be plain text.");

  if (mode === "meaning") {
    if (!DIRS.includes(dir)) throw new HttpError(400, `dir must be one of: ${DIRS.join(", ")}.`);
    if (tense != null || person != null) throw new HttpError(400, "tense and person only apply to conjugation answers.");
    return { deck, item, mode, dir, tense: null, person: null, typed: clean };
  }
  if (typeof tense !== "string" || !TENSE_PATTERN.test(tense)) throw new HttpError(400, "tense is required for conjugation answers.");
  if (!Number.isInteger(person) || person < 0 || person >= PERSON_COUNT) throw new HttpError(400, `person must be a whole number from 0 to ${PERSON_COUNT - 1}.`);
  if (dir != null) throw new HttpError(400, "dir only applies to meaning answers.");
  return { deck, item, mode, dir: null, tense, person, typed: clean };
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

// Body for POST /history/import: { deck?, rows: [{ item, tier, day, right, wrong }], claims?: [{ item, day }] }, the
// browser's local history of one deck in the digest's own shape, and the "I already know this" claims made while signed
// out (with their days). `today` is 'YYYY-MM-DD' (UTC). Rows for the same item, tier and day are merged. Nothing here can
// earn points: it only feeds the player's own levels, so the checks are about shape and plausibility.
// Returns { deck, rows, claims }.
export function parseHistoryImport(body, today) {
  const rows = body?.rows;
  if (!Array.isArray(rows)) throw new HttpError(400, 'Body must look like { "rows": [{ "item", "tier", "day", "right", "wrong" }] }.');
  const deck = parseDeck(body.deck);
  if (rows.length > HISTORY.MAX_IMPORT_ROWS) throw new HttpError(413, `At most ${HISTORY.MAX_IMPORT_ROWS} rows per import.`);

  const merged = new Map();
  for (const row of rows) {
    if (!row || typeof row !== "object" || Array.isArray(row)) throw new HttpError(400, "Each row must be an object.");
    const { tier, day } = row;
    const item = itemOf(row);
    if (!HISTORY_TIERS.includes(tier)) throw new HttpError(400, `tier must be one of: ${HISTORY_TIERS.join(", ")}.`);
    checkDay(day, today);
    if (typeof row.right !== "boolean" || typeof row.wrong !== "boolean") throw new HttpError(400, "right and wrong must be true or false.");
    if (!row.right && !row.wrong) throw new HttpError(400, "Each row must be right, wrong or both.");

    const key = [item, tier, day].join("|");
    const before = merged.get(key);
    merged.set(key, { item, tier, day, right: row.right || Boolean(before?.right), wrong: row.wrong || Boolean(before?.wrong) });
  }

  const claimed = body.claims === undefined ? [] : body.claims;
  if (!Array.isArray(claimed)) throw new HttpError(400, "claims must be a list.");
  if (claimed.length > HISTORY.MAX_IMPORT_CLAIMS) throw new HttpError(413, `At most ${HISTORY.MAX_IMPORT_CLAIMS} claims per import.`);
  const claims = new Map();
  for (const claim of claimed) {
    if (!claim || typeof claim !== "object" || Array.isArray(claim)) throw new HttpError(400, "Each claim needs an item and a day.");
    const item = itemOf(claim);
    checkDay(claim.day, today);
    const before = claims.get(item);
    if (!before || claim.day < before) claims.set(item, claim.day); // the earliest date wins
  }
  return { deck, rows: [...merged.values()], claims: [...claims].map(([item, day]) => ({ item, day })) };
}

function checkDay(day, today) {
  if (!isRealDay(day) || day < HISTORY.EARLIEST_DAY || day > today) {
    throw new HttpError(400, `day must be a date from ${HISTORY.EARLIEST_DAY} to today (YYYY-MM-DD).`);
  }
}

// 'YYYY-MM-DD' that is a real calendar day (not 2025-02-31).
function isRealDay(day) {
  if (typeof day !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return false;
  const date = new Date(`${day}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === day;
}
