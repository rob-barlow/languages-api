// Pure rules about points and time, with no database or HTTP, so they are easy to unit test.

import { MAX_ANSWERS_PER_DAY, MAX_ANSWERS_PER_MINUTE, POINTS } from "./config.js";

const DAY = 86400;
const WEEK = 7 * DAY;
const FIRST_MONDAY = 4 * DAY; // 1970-01-05 00:00 UTC, the first Monday after the Unix epoch

// Points for one answer. `answer` is { mode, dir, correct } (already validated).
export function pointsFor({ mode, dir, correct }) {
  if (!correct) return 0;
  return mode === "meaning" ? POINTS.meaning[dir] : POINTS.conj;
}

// Unix seconds of 00:00 UTC on the Monday that starts the week containing `seconds`.
export function weekStart(seconds) {
  return FIRST_MONDAY + Math.floor((seconds - FIRST_MONDAY) / WEEK) * WEEK;
}

// Unix seconds of 00:00 UTC on the day containing `seconds`.
export function dayStart(seconds) {
  return Math.floor(seconds / DAY) * DAY;
}

// `lastMinute` is how many answers the user has given in the last minute and `today` since 00:00 UTC.
// Returns an error message when one more answer would break a limit, otherwise null.
export function limitMessage({ lastMinute, today }) {
  if (lastMinute >= MAX_ANSWERS_PER_MINUTE) return "Too many answers; slow down a little.";
  if (today >= MAX_ANSWERS_PER_DAY) return "Daily answer limit reached; come back tomorrow.";
  return null;
}
