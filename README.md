# languages-api

The central API for the language-learning sites (`fr.`, `it.`, `es.`, `hi.`). A Cloudflare Worker
backed by a D1 (SQLite) database. It stores each signed-in user's answers, points, "already known" claims and
scoreboard name, separately per language.

## How it fits together

```
fr.robdev.uk ─┐
it.robdev.uk ─┼──► api.robdev.uk  (this project) ──► D1 database
es.robdev.uk ─┘          │
                         └─ verifies the session cookie with the auth service's public key
auth.robdev.uk  (separate project): Google or email-code sign-in, sets the shared session cookie
```

- **auth** answers "who is this?" by signing a session cookie scoped to `.robdev.uk`.
- **languages-api** (this project) trusts that cookie, using only the auth service's *public* key, and
  stores data against the user's id (`sub`). It never contacts the auth service per request and could
  not forge a session.
- **The sites** are static front-ends that call this API from the browser.

One database and one API serve every language. `lang` is a column, not a separate database, so a
future cross-language scoreboard is a single query.

## Folder layout

```
src/
  index.js        entry point: the request pipeline (route -> auth -> CSRF check -> handler -> CORS)
  router.js       the route table: every endpoint in one place
  routes/
    answers.js    handlers for recording answers, importing points and reading your score
    scoreboard.js the public scoreboard
    profile.js    your display name and opt-in
    reports.js    reports that an answer was marked wrong but should count
  db/
    answers.js    SQL for the answers log, imports and the scores totals
    scoreboard.js SQL for the boards (reads scores, never the log)
    profiles.js   SQL for display names
    reports.js    SQL for the answer reports
    games.js      SQL for the 1v1 results (created open, completed or expired by the Durable Object)
    users.js      SQL for the users table
  auth.js         verifies the session cookie (JWT) against the auth service's JWKS
  cors.js         allowed-origin checks, CORS headers, preflight, CSRF origin check
  game/           the 1v1 race: rules.js, lobby.js, messages.js (pure) and match.js (the Durable Object)
  points.js       pure rules: points per answer, week/day boundaries, answer limits
  validate.js     input validation (pure functions, unit tested)
  http.js         json() / readJson() / HttpError
  config.js       constants: languages, limits
scripts/          rebuild-scores.sql (recompute totals from the log)
migrations/       D1 schema (0001_init.sql ... 0005_answer_reports.sql)
test/             unit tests (npm test); test-helpers/d1.js runs the real SQL in memory
wrangler.jsonc    Worker, D1 binding, routes and non-secret config
```

Read in this order: `index.js` → `router.js` → `routes/answers.js` → `db/answers.js`.
The layers only call downwards: handlers use `db/` and `validate.js`; `db/` knows nothing about HTTP.

## Endpoints

All require a signed-in user (the `session` cookie) except `/health`. `:lang` is one of `fr`, `it`, `es`, `hi`.
Responses are JSON; errors look like `{ "error": "message" }`.

| Method | Path | Body | Result |
|---|---|---|---|
| `GET` | `/health` | | `{ ok: true }` |
| `POST` | `/languages/:lang/answers` | `{ deck?, item, mode, dir?, tense?, format?, correct, correction? }` | `{ awarded, total }`. `correction: true` marks "Count as correct" (only with `correct: true`) |
| `GET` | `/languages/:lang/score` | | `{ total, week }` (this user's points) |
| `POST` | `/languages/:lang/answers/import` | `{ points }` | `{ imported, total }`. One-off, capped at 150,000, all-time only; `409` if already done |
| `GET` | `/languages/:lang/history?deck=` | | `{ digest: [{ item, verb, tier, day, right, wrong }], claims: [{ item, verb, day }] }`: what the browser needs to work out how well each item of the deck is known (see below) |
| `POST` | `/languages/:lang/history/import` | `{ deck?, rows: [{ item, tier, day, right, wrong }], claims?: [{ item, day }] }` | `{ imported, claims }`. One-off per language and deck, a signed-out player's local history and claims (with their dates); up to 3,000 rows and 1,000 claims; `409` if already done |
| `PUT` | `/languages/:lang/claims/:item?deck=` | | `{ item, verb, day }`: "I already know this", dated today (UTC); a repeat keeps the first date |
| `DELETE` | `/languages/:lang/claims/:item?deck=` | | `{ ok: true }` (undo) |
| `GET` | `/scoreboard?lang=fr\|it\|es\|hi\|all&period=all\|week` | | `{ entries: [{ rank, name, points, you }], you }`. **Public** (works signed out) |
| `POST` | `/languages/:lang/games` | `{ bands?: [100, 300, 500, 1000], dir?: 'fr-en' \| 'en-fr', seconds?: 30 \| 60 \| 120 \| 300 \| 1800, mode?: 'meaning' \| 'conj' \| 'both' \| 'choice', tenses?: string[] }` (bands: any non-empty subset, the verb ranks 1-100, 101-300, 301-500, 501-1000, default `[100, 300]`; the older `maxRank` is still accepted. dir: `fr-en` shows the verb and you type the English, the default; `en-fr` the other way round. seconds: how long the race lasts, default 30; the lead that ends it early grows with the length: 5, 8, 12, 20, 40. mode: the questions, meaning (the default), conjugation, a mix of both, or `choice` (meaning questions answered by picking from four options); tenses: for conjugation, the tense keys to ask about, `[]` (the default) meaning all of the language's, only their shape is checked here. When conjugation or multiple choice is asked, `start` and `hello` also carry `rolls`, one random number per card, from which each browser works out the tense and person, or the four options, the same way) | `{ code }`: a new 1v1 match, caller is the host. Any other unfinished match this user hosts is cancelled |
| `POST` | `/languages/:lang/reports` | `{ deck?, item, mode, dir? \| tense + person, typed }` | `{ ok: true }`: "this answer should have counted", stored for review (a repeat is accepted and ignored; `429` after 20 a day) |
| `GET` | `/games/:code` | | `{ ok: true }` if that match exists, else `404 "Match not found."` (the join box checks a typed code with this) |
| `DELETE` | `/games/:code` | | `{ ok: true }`: the host closes their own match (they pressed Back to change the settings), so the link leads nowhere. `409` once a guest has joined. Anyone else's code, or one that is gone, is a quiet `{ ok: true }` |
| `GET` | `/games/:code/ws` | | WebSocket upgrade into the match (see below) |
| `GET` | `/me/profile` | | `{ displayName, public }` |
| `PUT` | `/me/profile` | `{ displayName, public }` | the saved profile; `409` if the name is taken |

Send an item's key in the URL percent-encoded (`%C3%AAtre`); `encodeURIComponent` does this.

**Decks** (decision 0018 in language-learning-apps). A deck is a kind of word: `verbs`, and later `phrases`, `nouns`,
`adjectives` (`DECKS` in `src/config.js`). A request names its deck with `deck` in the body, or `?deck=` on a `GET`,
`PUT` or `DELETE`, and means `verbs` when it names none. A language only answers for the decks in `LANG_DECKS`, which is
`verbs` for each language, plus `phrases` for French, until a site gets another. An item's key is the verb's infinitive or the phrase's text, the same shape
either way (`ITEM_PATTERN`). `conj` answers are only valid for a deck with conjugation. The JSON field was called `verb`
before decks: it is still read when `item` is missing, and responses carry both until older browsers are gone.

**Points.** `POST .../answers` logs one answer; the server decides the points (100 for a correct meaning
into English, 150 out of English, 100 for conjugation, 50 for a meaning question picked from options (`format: "choice"`, either way round), 0 for wrong answers) and never trusts a score from the
client. The same card pays in full for its first 3 correct answers each UTC day, then 10%; the reply's
`awarded` says what was actually paid. `mode` is `meaning` (needs `dir`: `fr-en` or `en-fr`) or `conj` (needs `tense`). Limits: 30 answers a
minute and 1,000 a day (`429`). Weeks run Monday 00:00 UTC. Design and decisions:
[language-learning-apps/docs/specs/scoreboard.md](../language-learning-apps/docs/specs/scoreboard.md).

**Knowledge history** (decision 0011 in language-learning-apps). `GET .../history` returns a *digest* of the answers log, not
the log: one row per item, tier and UTC day, with `right` and `wrong` flags. Only meaning questions and real answers count
(the points import is left out). `tier` is `choice` (picked from options), `typed-fr-en` (the language into English) or
`typed-en-fr`. "Count as correct" (`correction` rows) cancels one wrong answer for the same item and tier that day and is not a
success. A player's uploaded local history is merged in. The latest 30 days of each item and tier come back, at most 20,000 rows,
per deck (a read is about one deck, so a long history in one cannot push another out).
The levels themselves are worked out in the browser. Claims never affect points, the scoreboard or 1v1.

**Scoreboard.** Only players who chose a display name and ticked "show me" appear (top 50, ties share a rank).
The response never contains account names, emails or ids. `you` is `{ points, rank, listed }` for a signed-in
caller (rank is `null` when not listed). Names are 2-20 letters, digits, spaces, `_` or `-`, unique ignoring case.
The board reads the `scores` table; if it ever disagrees with the log, `npm run db:rebuild-scores:local|remote`
rebuilds it from `answers`.

**1v1 race.** One `Match` Durable Object per match (`src/game/match.js`), reached by its code over a WebSocket.
The rules are pure functions in `src/game/rules.js`; the message formats are in the spec. Both players press Ready
(`{ type: "ready", ready: true }`) before the race starts, and the same message after it means "rematch": when both
say so, the room starts a new game with a new row in the `games` table. The socket checks the session
cookie and the `Origin` header (WebSockets are not covered by CORS). Try it with `npm run test:game`: it starts this
Worker against a fake auth service and plays whole matches (about 40 seconds; add `-- --long` for the draw case,
or `-- --dump <file>` to save one match's real messages as JSON).
Spec: [language-learning-apps/docs/specs/versus-game.md](../language-learning-apps/docs/specs/versus-game.md).

Status codes: `400` invalid input (the body has `error`, and `errors` listing each problem when there are several), `401` not signed in, `403` origin not allowed, `404` unknown
language or route, `405` wrong method, `413` body too large, `415` not JSON, `409` name taken or points already imported, `429` too many answers.

## Data model

See [migrations/0001_init.sql](migrations/0001_init.sql) and [migrations/0002_scoreboard.sql](migrations/0002_scoreboard.sql) (+ `0003_import_once.sql`).

- `users (sub, name, picture, created_at, email)`: `sub` is Google's stable user id, or `email:<uuid>` for
  email-code users. The auth service creates the row at sign-in (and owns `email`); this API refreshes
  `name` and `picture` when a user saves something. `name` and `email` are private: never return them to other users.
- `answers`: append-only log, one row per answer, with the points awarded. The source of truth. `format` is `typed` or `choice` (a meaning question picked from options, `0007_answer_format.sql`).
- `claims (user_sub, lang, deck, verb, day)`: "I already know this"; deleting the row is the undo (`0008_knowledge.sql`).
  Every table with a `deck` column (`answers`, `answer_reports`, `claims`, `history_import`) has it from `0010_decks.sql`,
  `'verbs'` for older rows; the column called `verb` holds any deck's item key, and was not renamed because of the
  migrate-then-deploy gap.
- `history_import (user_sub, lang, deck, verb, tier, day, got_right, got_wrong)`: a signed-out player's local history, brought over once per deck;
  the same shape as the digest, never part of the answers log. `answers.correction` (also `0008`) marks "Count as correct" rows.
- `scores (user_sub, lang, total, week_start, week_points)`: running totals the scoreboards read; rebuildable from `answers`.
- `profiles (user_sub, display_name, public)`: opt-in public name for the scoreboard; the only name ever shown.
- `answer_reports`: a player's report that `typed` should count for a card (deck, item, mode, dir or tense + person), status
  `new` / `accepted` / `rejected`. One per player per card per answer. Never returned by any endpoint: the owner reviews them
  (see the spec, [language-learning-apps/docs/specs/answer-feedback.md](../language-learning-apps/docs/specs/answer-feedback.md)).
- `games`: one row per 1v1 match, identified by `(code, created_at)`; created `open`, then completed `finished`
  (winner and reason) or `expired` by the Durable Object. See [migrations/0004_games.sql](migrations/0004_games.sql); `0006_forfeit.sql` added the reason `forfeit` (a player clicked Leave during a race, so the other one won).

## Security model

- **Identity** comes only from the verified session JWT (ES256, issuer = the auth service). The user id
  is never taken from the URL or body, so one user cannot read or write another's data.
- **CSRF**: the session cookie is shared across all of `.robdev.uk`, so any sibling site's browser
  requests carry it. Requests that change data must therefore come from an allowed `Origin`
  (`ALLOWED_HOSTS`) and use `Content-Type: application/json` (a plain HTML form can't).
- **CORS**: only `ALLOWED_HOSTS` sites may read responses. List the exact language sites, not the
  whole domain.
- **Input** is validated before it reaches SQL (language whitelist, verb pattern, size
  limits), and all queries use bound parameters.

## Local development

You need the [auth](../auth) service running locally (`npm run dev` there, port 8787), because this
API fetches its public key.

```bash
npm install
cp .dev.vars.example .dev.vars     # AUTH_URL=http://localhost:8787, ALLOWED_HOSTS=localhost
npm run db:migrate:local           # creates the local SQLite database
npm run dev                        # http://localhost:8789
npm test                           # unit tests
```

## Deploying

1. Create the database once: `npx wrangler d1 create languages`, then paste the printed
   `database_id` into [wrangler.jsonc](wrangler.jsonc).
2. Check the `vars` in `wrangler.jsonc`: `AUTH_URL` and `ALLOWED_HOSTS`.
3. `npm run db:migrate:remote`
4. `npm run deploy`. The `routes` entry attaches `api.robdev.uk` (the domain must be on Cloudflare DNS).

## Common changes

- **Add a language**: add its code to `LANGS` in [src/config.js](src/config.js), add its site to
  `ALLOWED_HOSTS`, and deploy. No migration.
- **Add an endpoint**: write a handler in `src/routes/`, any SQL in `src/db/`, and add one line to
  `src/router.js`.
- **Change the schema**: add `migrations/0002_<name>.sql` and run the migrate commands. Never edit
  an applied migration.
