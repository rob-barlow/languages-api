// App-wide constants. To support a new language, add its code to LANGS (no migration needed).

export const LANGS = ["fr", "it", "es"];

// The three piles a verb can be in. Verbs the user hasn't sorted have no row at all.
export const PILES = ["dont", "sometimes", "always"];

// Points for a correct answer. Wrong answers, "I don't know" and skips earn 0, and points never go down.
// (Decision 0001 in language-learning-apps/docs.) The front end has its own copy for signed-out play; this one wins.
export const POINTS = {
  meaning: { "fr-en": 100, "en-fr": 150 }, // translating *into* the language is harder, so it pays more
  conj: 100,
};
export const MODES = ["meaning", "conj"];
export const DIRS = ["fr-en", "en-fr"]; // the codes are historical; they apply to every language

// A tense key such as "presente" or "passato_prossimo".
export const TENSE_PATTERN = /^[a-z_]{1,32}$/;

// Anti-abuse limits (decision 0004). 1,000 answers a day is at most 150,000 points.
export const MAX_ANSWERS_PER_MINUTE = 30;
export const MAX_ANSWERS_PER_DAY = 1000;

// Name of the session cookie set by the auth service.
export const SESSION_COOKIE = "session";

// A verb is a lemma such as "être" or "s'asseoir": letters (any script), spaces, hyphens, apostrophes.
export const VERB_PATTERN = /^[\p{L}\p{M}'’ -]{1,64}$/u;

// Upper bounds, to keep a single request cheap.
export const MAX_IMPORT_ENTRIES = 2000;
export const MAX_BODY_BYTES = 256 * 1024;
