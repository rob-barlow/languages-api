# languages-api: notes for Claude

The central API for the language sites (fr/it/es): a Cloudflare Worker + D1 (SQLite) at api.robdev.uk, plus one
Durable Object class (`Match`) for 1v1 races. Read `README.md` first (layout, endpoints, data model, security).

## Where things live

| What | Where |
|---|---|
| This repo | `c:\dev\repos\github\languages-api` |
| The sites (client of this API) | sibling `..\language-learning-apps` |
| Sign-in service (issues the session cookie) | sibling `..\auth` |
| Decisions and specs (scoreboard, 1v1) | `..\language-learning-apps\docs\` |

## Commands

- `npm test` runs the unit tests (`node --test`); SQL is tested against a real in-memory D1 (`test-helpers/d1.js`).
- `npm run test:game` plays real 1v1 matches over WebSockets against `wrangler dev` with a fake auth service
  (about 40 s; `-- --long` adds the draw case). Run it after touching `src/game/` or the socket route.
- The browser test lives in the sites repo: `cd ..\language-learning-apps\tools\e2e && npm test`.
- `npm run dev` (port 8789, needs `.dev.vars`), `npm run db:migrate:local`.

## Rules

- **Production commands are run by the owner**, not by Claude (wrangler cannot authenticate from Claude's shell):
  `db:migrate:remote`, `deploy`. Say exactly what to run and wait for the go-ahead. Migrate before deploying code
  that needs the new schema.
- Never edit an applied migration; add the next `migrations/000N_name.sql`.
- Identity comes only from the verified session JWT, never from the URL or body. Never return a user's account
  name or email to anyone else; only the opt-in display name is public.
- The server decides points. Do not trust a score from the client.
- Layers only call downwards: `routes/` use `db/` and `validate.js`; `db/` knows nothing about HTTP.
- Game rules stay pure (`src/game/rules.js`, `lobby.js`, `messages.js`, no Cloudflare code) so `node --test` covers
  them. `match.js` (the Durable Object) is a thin wrapper. Put new rules in the pure files, with tests.
- WebSockets bypass CORS: the socket route checks `Origin` itself, and overwrites the `X-Player-*` headers it
  forwards to the Durable Object. Keep it that way.
- Do not disable certificate or revocation checks to get around a network problem.
- Prefer readable code and comment the why. Small commits, one concern each. Do not commit or push unless asked.

## Windows pitfalls

- `curl` fails the revocation check (`CRYPT_E_NO_REVOCATION_CHECK`): use Python `urllib` or Node `fetch`.
- Backslash escapes get mangled by shell heredocs. Use the Edit or Write tool for code.
