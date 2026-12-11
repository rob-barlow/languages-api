// Handler for reporting a wrongly marked answer. `ctx` is { request, env, params, user } (see router.js).

import { MAX_REPORTS_PER_DAY } from "../config.js";
import { addReport, countReportsToday } from "../db/reports.js";
import { HttpError, json, readJson } from "../http.js";
import { parseLang, parseReportBody, requireConjugation } from "../validate.js";

// POST /languages/:lang/reports   body { verb, mode, dir? | tense + person, typed }  ->  { ok: true }
// "I think this answer should have counted." Stored for the owner to review (decision 0008); the reply is the same
// whether the report was new or a repeat. The API has no verb data, so it cannot tell a nonsense verb from a real
// one: the review step does.
export async function create({ request, env, params, user }) {
  const lang = parseLang(params.lang);
  const report = parseReportBody(await readJson(request));
  requireConjugation(lang, report.mode);
  const now = Math.floor(Date.now() / 1000);

  if ((await countReportsToday(env.DB, user.sub, now)) >= MAX_REPORTS_PER_DAY) {
    throw new HttpError(429, "Daily report limit reached; come back tomorrow.");
  }
  await addReport(env.DB, user, lang, report, now);
  return json({ ok: true });
}
