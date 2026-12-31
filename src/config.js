// App-wide constants. To support a new language, add its code to LANGS (no migration needed).

export const LANGS = ["fr", "it", "es", "hi"];

// What each language has, so the API refuses what the site could never ask. These mirror the sites' own data
// (language-learning-apps/src/languages/<code>): the number of verbs, and whether there are conjugation questions
// (Hindi is meaning-only for now). Keep them in step when a language grows.
export const VERB_COUNT = { fr: 1000, it: 1000, es: 1000, hi: 100 };
export const CONJUGATION_LANGS = ["fr", "it", "es"];

// The decks of words a site can practise (decision 0018). LANG_DECKS is which of them each language has so far: the API
// refuses an answer for a deck a language does not offer. Add a deck to a language here when its site gets it.
export const DECKS = ["verbs", "phrases", "nouns", "adjectives"];
export const DEFAULT_DECK = "verbs"; // what a request that names no deck means, so older browsers keep working
export const LANG_DECKS = { fr: ["verbs", "phrases"], it: ["verbs"], es: ["verbs"], hi: ["verbs"] };
export const CONJUGATION_DECKS = ["verbs"]; // the decks with conjugation questions


// Points for a correct answer. Wrong answers, "I don't know" and skips earn 0, and points never go down.
// (Decision 0001 in language-learning-apps/docs.) The front end has its own copy for signed-out play; this one wins.
export const POINTS = {
  meaning: { "fr-en": 100, "en-fr": 150 }, // translating *into* the language is harder, so it pays more
  conj: 100,
  choice: 50, // a meaning question answered by picking from a few options (either direction): easier than typing, so half
};
export const MODES = ["meaning", "conj"];
export const DIRS = ["fr-en", "en-fr"]; // the codes are historical; they apply to every language
export const FORMATS = ["typed", "choice"]; // how a meaning question was answered; conjugation is always typed

// A tense key such as "presente" or "passato_prossimo".
export const TENSE_PATTERN = /^[a-z_]{1,32}$/;

// Anti-abuse limits (decision 0004). 1,000 answers a day is at most 150,000 points.
export const MAX_ANSWERS_PER_MINUTE = 30;
export const MAX_ANSWERS_PER_DAY = 1000;

// Per-card daily cap (decisions 0001 and 0004): within one UTC day, the same card (verb + mode + dir + tense) pays
// full points for its first FULL_PAYS correct answers, then only REDUCED_PERCENT of them. This stops one card
// being ground over and over, without ever punishing a player.
export const FULL_PAYS_PER_CARD_PER_DAY = 3;
export const REDUCED_PERCENT = 10;

// Reports of wrongly marked answers (decision 0008).
export const MAX_REPORTS_PER_DAY = 20;
export const MAX_REPORTED_ANSWER_LENGTH = 100;
export const PERSON_COUNT = 6; // every language has six persons (je, tu, il/elle, nous, vous, ils/elles)

// Scoreboard and profiles.
export const SCOREBOARD_SIZE = 50;
export const PERIODS = ["all", "week"];
export const DISPLAY_NAME_MIN = 2;
export const DISPLAY_NAME_MAX = 20;
// Letters, digits, "_" and "-", with single spaces between words.
export const DISPLAY_NAME_PATTERN = /^[\p{L}\p{N}_-]+(?: [\p{L}\p{N}_-]+)*$/u;

// Points a signed-out player may bring over when they first sign in: one day's maximum (decision 0004).
// They live only in the browser and cannot be verified, so anything above this is cut down to it.
export const MAX_IMPORTED_POINTS = 150000;
export const MAX_IMPORT_REQUEST_POINTS = 5000000; // a request claiming more than this is rejected as nonsense

// 1v1 verb race (decision 0007, spec versus-game.md). Times are in milliseconds.
export const GAME = {
  COUNTDOWN_MS: 3000, // "3, 2, 1" before the clock starts
  SUDDEN_DEATH_MS: 30000, // if still level: next correct answer wins; nobody scores in this time = draw
  MIN_ANSWER_GAP_MS: 500, // a person cannot answer faster; also what makes the card count enough
  // The lengths of race the host can pick, with the lead that ends it early: being that many correct answers ahead wins
  // at once. A longer race needs a bigger lead, or one early run of answers would decide a 30 minute match.
  TIMES: [
    { seconds: 30, lead: 5 },
    { seconds: 60, lead: 8 },
    { seconds: 120, lead: 12 },
    { seconds: 300, lead: 20 },
    { seconds: 1800, lead: 40 },
  ],
  DEFAULT_SECONDS: 30,
  BANDS: [100, 300, 500, 1000], // the host ticks bands of verb rank, each named by its last rank: 1-100, 101-300, ...
  DEFAULT_BANDS: [100, 300], // i.e. the top 300
  // Which way the host picks for the questions: 'fr-en' is "the language into English", 'en-fr' the other way (the
  // codes are historical and apply to every language, as in the sites' cards).
  DIRS: ["fr-en", "en-fr"],
  DEFAULT_DIR: "fr-en",
  // What the questions are: 'meaning' (translate the verb, the default), 'conj' (conjugate it), 'both' (a mix) or
  // 'choice' (meaning questions answered by picking from four options). For
  // conjugation the host also ticks which tenses (keys such as "present"; the server cannot know a language's tenses,
  // so it only checks their shape, and a browser ignores any it does not recognise).
  MODES: ["meaning", "conj", "both", "choice"],
  DEFAULT_MODE: "meaning",
  MAX_TENSES: 20,
};

// Name of the session cookie set by the auth service.
export const SESSION_COOKIE = "session";

// An item's key is a verb's lemma such as "être" or "s'asseoir", or a phrase such as "a pesar de": letters (any script),
// spaces, hyphens, apostrophes.
export const ITEM_PATTERN = /^[\p{L}\p{M}'’ -]{1,64}$/u;

// Upper bounds, to keep a single request cheap.
export const MAX_BODY_BYTES = 256 * 1024;

// Knowledge tracking (decision 0011). A "tier" is how a meaning question was answered: picked from options, or typed
// (fr-en: the language into English; en-fr: English into the language). The names match the sites' knowledgeSettings.js.
export const HISTORY_TIERS = ["choice", "typed-fr-en", "typed-en-fr"];
export const HISTORY = {
  DAYS_PER_VERB_TIER: 30, // the digest keeps the latest 30 days of each verb and tier
  MAX_ROWS: 20000, // and never more than this many rows in one response
  MAX_IMPORT_CLAIMS: 1000, // and up to this many "I already know this" claims
  MAX_IMPORT_ROWS: 3000, // rows a signed-out player may upload once at first sign-in (a 256 KB body holds about 3,500)
  EARLIEST_DAY: "2020-01-01", // an uploaded day outside EARLIEST_DAY..today is nonsense
};
