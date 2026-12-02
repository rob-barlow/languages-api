// App-wide constants. To support a new language, add its code to LANGS (no migration needed).

export const LANGS = ["fr", "it", "es"];

// The three piles a verb can be in. Verbs the user hasn't sorted have no row at all.
export const PILES = ["dont", "sometimes", "always"];

// Name of the session cookie set by the auth service.
export const SESSION_COOKIE = "session";

// A verb is a lemma such as "être" or "s'asseoir": letters (any script), spaces, hyphens, apostrophes.
export const VERB_PATTERN = /^[\p{L}\p{M}'’ -]{1,64}$/u;

// Upper bounds, to keep a single request cheap.
export const MAX_IMPORT_ENTRIES = 2000;
export const MAX_BODY_BYTES = 256 * 1024;
