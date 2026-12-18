---
paths:
  - "src/app/api/**"
  - "src/lib/db.ts"
  - "src/lib/session.ts"
  - "src/lib/require-user.ts"
  - "src/lib/*-payload.ts"
  - "src/lib/return-path.ts"
  - "src/lib/units-store.ts"
  - "scripts/lib/schema.mjs"
  - "scripts/lib/unit-anchors.mjs"
  - "scripts/db-migrate.mjs"
  - "scripts/lib/migrate.mjs"
  - "scripts/lib/schema-diff.mjs"
  - "scripts/delete-account.mjs"
  - "src/lib/*-db.ts"
  - "src/lib/{lan-sign-in,set-up,not-set-up,mentor-stream,auth-config,model-fuse}.ts"
  - "scripts/mentor/**"
  - "scripts/check-units.mjs"
  - "shared/selection.ts"
---

## Back-end conventions

- **The API route handlers have no automated tests, by choice. Do not "fix" that by mocking `next/headers`** — the mock would be the thing under test. Logic that does not touch the request store goes in the tested helpers (`units-payload.ts` and the other `*-payload.ts`, `require-user.ts`, `db.ts`, `return-path.ts`).
- **`unitKey`, the table's unique index (`COALESCE(selected_text, '')` included) and `CONFLICT_TARGET` in `app/api/units/route.ts` are three copies of one column list** and must agree, or the database writes duplicate rows.
- **The mentor routes (`/api/mentor/*`) are POST only**, because `refuseForeignOrigin` lets every GET through and each call costs money. **One paid call per line**: `claimAnalysis` inserts or reclaims a `pending` row, and only the request that got the row calls the model. **`model_calls` counts each account's model calls per UTC day (`utcDay`)** and stops at `FUSE_CALLS_PER_DAY`, the fuse. Saves judge meanings in `after()` only when `ANT_KEY` is set. `chargeModelCall` adds one only while under the limit (a 429 says `fuse`), and a model call that fails before it has streamed anything is refunded on the same day; a follow-up is charged only after its reads have succeeded.
- **A route that calls the model or Azure refuses right after sign-in when its key is missing: 501 `{ error: "not-set-up", feature, needs }` from `refuseNotSetUp` (`lib/set-up.ts`)**, calling and charging nothing. `needs` holds variable names only (`setUpNeeds`, `lib/not-set-up.ts`): `ANT_KEY`; `AZURE_SPEECH_KEY`, plus `AZURE_SPEECH_REGION` when the key is set and the region is not. `mentor/chat` refuses only `send` and `mentor/practice` only `ask`, so reading a conversation and code-graded practice still work.
- **`GET /api/shadow/word` is the one paid GET**: the speaker's `<audio>` points at it and plays inside the tap (iPad keeps the gesture), so it can't be a POST. It synthesizes only a `sayable` word for a signed-in account, answers `Range` with 206, keeps a word per instance once synthesized, and the browser caches it a month.
- **Once a mentor route has called the model, it answers 200 with NDJSON** (`streamResponse` in `lib/mentor-stream.ts`): `delta` lines, then one `done` or `error` line. Refusals before the model call (400, 401, 403, 409, 429, 501, 503) stay plain JSON statuses. **A stream's failure is only in its last line**, and the route keeps storing the answer after the reader goes away.
- **Saving an expression calls no model for its relations.** `after()` in `POST /api/units` only judges which meaning was saved. Relations (`expression_links`) are written only by `relink.mjs`, after the user approves its report, and by `scripts/mentor/daily.mjs` each night for expressions not yet in `expression_link_checks`; the prompts and schemas live in `shared/expression-links.json`. `GET /api/links` only reads them.
- **`maxDuration` is at most 60 on every route**: on Vercel's Hobby plan without Fluid compute a larger value fails the deploy after a green build. The model call's deadline stays under it, so a route can still record its failure: the client's `timeout` × (`maxRetries` + 1), and **on a streamed call an abort signal with the same deadline**, since the SDK's `timeout` stops counting once the response headers arrive.
- **The client is built with `apiKey: process.env.ANT_KEY`, never the SDK's default.** `ANTHROPIC_API_KEY` in `.env.local` would be inherited by the content scripts' `claude -p` and bill the nightly run to the key.
- **To check what a mentor route sends the model, or its failure path, without paying, start `pnpm dev` with an invalid key** (`ANT_KEY=invalid pnpm dev`; a variable already in the environment wins over `.env.local`). Every model call then fails and is refunded. `ANTHROPIC_LOG=debug` folds the body's arrays to `[Array]`; to read what was sent, start it with `NODE_OPTIONS=--import <preload>` wrapping `fetch` to write each body sent to `api.anthropic.com` to a file.
- **A model answer is used only after `stop_reason` is `end_turn` and it matches the schema** (`matchesSchema` checks it against the same shared file the request sends: `shared/sentence-analysis.json`, `shared/review.json`). **Those two files hold only schemas, because the browser imports them; the prompts, the model and the prompt versions are in `shared/*-prompts.json`, read only through `src/lib/mentor-prompts.ts` (`server-only`) and by the scripts.**
- **The review routes (`/api/review/*`) and `/api/units/senses` are POST only, like the mentor's, and follow the same claim, fuse and NDJSON rules.** A grade claims its `review_attempts` row; a mentor sentence is written only by `daily.mjs`, into a row whose id is `generatedAttemptId` and whose `session_id` is the day it is asked on; a day's summary is claimed again once an answer lands after it, and a failed rewrite keeps the old one; a claim older than `STALE_PENDING_SECONDS` can be taken again.
- **A card's schedule changes only through `applyAnswer`, one statement guarded by `row_version`.** A version the client did not see, or a suspended card, is a 409. `/api/review/answer` re-scores a fill-in-the-blank itself, refuses a grade the rules do not allow, and answers an attempt already applied with the card as it stands.
- **`mentor/analysis` takes the line, the two lines either side and the episode's name from the captions and `index.json` (`explainContext`), never from the request**; a line the episode does not have is a 400 and costs nothing.
- **The routes that read the library (`grade`, `answer`, `mentor/analysis`, `mentor/chat`, `shadow/original`, `shadow/score`, `shadow/word-score`) list its files in `outputFileTracingIncludes` and everything else under `public/podcast-folder/` in `outputFileTracingExcludes`** (`next.config.ts`). Without the excludes the trace pulls in the whole folder, audio included.
- **LAN sign-in (`lib/lan-sign-in.ts`) runs only under `next dev` with `DEV_LAN_SIGN_IN=1` and `Host` exactly `<NEXT_PUBLIC_DEV_LAN_HOST>:3001`** (`request.headers.get("host")`, never `nextUrl.host`, which is the dev server's own `localhost`). There `requireUser` takes the account in `.dev-lan-account.json` (written by a dev Google sign-in, read on every request) before the cookie, sets no cookie, and refuses a write whose `Origin` is missing or another host. Sign-out there also sets `voxbatim_lan_signed_out`, which turns LAN sign-in off for that device; `/api/auth/google` there clears it and goes back to `from` without Google. **A sign-in that fails or is cancelled redirects to `from`, never to a page of its own, with the reason and `from` in `voxbatim_sign_in_failed`** (`encodeSignInReturn`, 60s, readable by script). The OAuth `state` is signed and carries `from` and the start time (`signReturnState`), so the callback takes `from` from it first, then from the OAuth cookie, then `/`; with the cookie gone it lands on `from` silently when a session is already valid, and records `expired` when the sign-in started at least `OAUTH_MAX_AGE_SECONDS` ago. Route handlers redirect with `redirect(path)` from `next/navigation`, never `new URL(path, request.url)`.
- **`user_id` is an `accounts.id`, never a provider's user id.** A sign-in finds or makes its account through `resolveAccount(sql, provider, providerUserId)` (`lib/accounts-db.ts`) and the cookie carries it as `account`; a cookie without one is resolved on its next request and re-signed. A new provider goes through the same function, and a new table with a `user_id` goes in `ACCOUNT_TABLES` (`schema.mjs`), which ties it to `accounts` with `ON DELETE CASCADE`. `scripts/delete-account.mjs` is the only way an account is deleted.
- **`db-migrate.mjs` creates only what is missing.** A changed column or index is reported by `--check` and fixed by hand; a CHECK or FOREIGN KEY is added `NOT VALID` and then validated, so a row that breaks it is reported, never deleted.
- Sign-out only clears the cookie on the device it runs on (and, on the LAN dev host, sets the marker above). `requireUser` checks the cookie's email against `AUTH_ALLOWED_EMAILS` on every request, so removing an email signs that account out everywhere, and rotating `AUTH_SECRET` signs everyone out. Do not add a token table. (`push_subscriptions` holds where to send notifications, never who is signed in.)
- **A test's snapshot of `episode_listening` is its `id`s**, like any other table's.
- **A test that can update rows that existed before it snapshots those rows whole and writes them back afterwards**; deleting the ids not in the snapshot only undoes inserts. Today's `review_attempts` rows from the `daily_plan` (`generated:…`) are updated in place by answering, as are `review_cards`.

**`episode_completions`** — behavior in `.claude/rules/finished.md`

- **Its own table, never a `finished_at` column on `episode_progress`**: a position is state that is overwritten, a completion is an event written once. Do not merge them.
- **Write-once is enforced by the unique index and `on conflict do nothing`**, never by application code and never with `do update`.
- **Nothing deletes from it except a reader's own undo, scoped to one user and one slug.**
