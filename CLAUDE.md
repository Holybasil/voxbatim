# CLAUDE.md

Rules this repository must follow. **Rules only — no rationale, no history.**
Setting the app up → [README.md](./README.md).
What a term means → [GLOSSARY.md](./GLOSSARY.md). VTT, DAI, cue, guid, DTW, `t_dtw`, unit, slug and the
rest are used unexplained throughout these files; that is the one place they are defined.

The rest of the rules are in `claude-config/rules/`, linked from `.claude/rules/`; skills likewise live in
`claude-config/skills/`. Edit and create them there, since `.claude/` asks before every write; link a new one from the
repository root with `ln -s ../../claude-config/rules/<name>.md .claude/rules/<name>.md` (a skill:
`ln -s ../../claude-config/skills/<name> .claude/skills/<name>`). Claude Code loads each rule file only once a session
reads or edits a file under its paths:

| File | Loaded for | Covers |
|---|---|---|
| [runtime.md](./claude-config/rules/runtime.md) | `src/**` | Errors, toasts, queries and caching, site-wide traps |
| `episode.md`, `mentor-dialog.md`, `mentor-panel.md`, `notes.md`, `records.md`, `saved-expressions.md`, `review.md`, `finished.md`, `notifications.md`, `site-nav.md`, `search.md` | that feature's files under `src/` and `shared/`; for `review.md` and `notifications.md` also the mentor scripts | How that feature behaves |
| [frontend-conventions.md](./claude-config/rules/frontend-conventions.md) | `src/**` | Components, Base UI, Tailwind |
| [design.md](./claude-config/rules/design.md) | `src/**` | Design judgement, tokens, type, spacing, layout, waiting |
| [design-components.md](./claude-config/rules/design-components.md) | `src/components/**`, `src/app/**/_components/**`, `src/app/**/*.tsx`, `src/**/*.css` | How controls look and which to pick |
| [backend-conventions.md](./claude-config/rules/backend-conventions.md) | `src/app/api/**`, the server-side `src/lib/` files, the schema, units and account scripts, `scripts/mentor/**`, `shared/selection.ts` | API handlers, the units column list, sessions, `episode_completions` |
| [data-contracts.md](./claude-config/rules/data-contracts.md) | `scripts/**`, `src/**`, `public/podcast-folder/**`, `shared/**` | Episode file formats, and the caption timing and text the player depends on |
| [pipeline.md](./claude-config/rules/pipeline.md) | `scripts/**`, `public/podcast-folder/**` | Content scripts: audio, ad trimming, splitting, aligning, translating |

Any agent other than Claude Code reads a row's file before reading or editing a path in that row.

**A session that runs a content script without having read a file under `scripts/` or `public/podcast-folder/` reads
`pipeline.md` and `data-contracts.md` first.** A session that runs `db-migrate.mjs`, `delete-account.mjs` or
`scripts/mentor/*` reads `backend-conventions.md` first. A session drawing a mockup reads `design.md` and
`design-components.md` first.

## Working agreement

- Keep the rule files free of narrative. A new rule goes in the narrowest file whose paths cover every session that needs it.
- Never push a copy holding episodes (captions and translations of other people's shows) to a public repository or a fork.

## Project

Podcast rolling-captions reader: one episode = audio + sentence-level captions, highlighted line by line, and clicking a sentence seeks to its start. Next.js 16 App Router + React 19.

**Content is static files under `public/podcast-folder/` and never touches a database.** Listening, captions and translations work signed out and would survive the database being deleted. The database holds only what readers save, behind Google sign-in for a listed set of accounts, reached through `/api/*`. **Nothing on the reading path may start depending on the database.**

## Commands

```bash
pnpm dev                # next dev (Turbopack), port 3001; writes to .next/dev
# dev over https, the only way a phone or tablet on your network gets a microphone on dev; needs NEXT_PUBLIC_DEV_LAN_HOST and a certificate for that host
pnpm dev --experimental-https --experimental-https-key <key.pem> --experimental-https-cert <cert.pem>
pnpm build              # production build; writes to .next
pnpm start              # serve the production build, port 3000; PORT=xxxx to change
pnpm lint               # eslint . (prettier violations are errors), then check-design-tokens.mjs, then check-conflict-markers.mjs, then check-rule-size.mjs
pnpm test               # both suites: node --test over scripts/ and shared/, then vitest over src/
pnpm test:scripts       # scripts/**/*.test.mjs and shared/**/*.test.mjs only (node:test)
pnpm test:src           # src/**/*.test.ts only (vitest)
pnpm test:watch         # vitest in watch mode
pnpm exec tsc --noEmit  # type check; there is no typecheck script

# Apply the database schema — the only thing in the repo that writes schema. Always --check first.
node --env-file=.env.local scripts/db-migrate.mjs [--check]

# Write a signed-in browser state (Playwright storage state) for tests; the file goes outside the repo, --hours N sets its life (default 1)
node --env-file=.env.local scripts/test-sign-in.mjs <file.json>
```

Content scripts → [pipeline.md](./claude-config/rules/pipeline.md). **Adding an episode has a skill, `add-episode`: asked in a session, run `node scripts/add-episode.mjs "<link>"` there; `./scripts/routine/new-episode.sh` starts only the scheduled evening routine, in tmux.**

- **Twenty-one environment variables in eight groups that never mix, all in `.env.local`; `.env.example` lists them. Never print their values or let one into a transcript.**
  - **Site** — `NEXT_PUBLIC_SITE_ORIGIN` (the address shared links and Google sign-in use, and the one `wait-live.mjs` checks; on Vercel it may stay unset, and the project's production domain is used).
  - **Saving** — `DATABASE_URL` (Neon), `AUTH_SECRET` (signs the session cookie; rotating it signs every device out), `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` (the Google sign-in client), `AUTH_ALLOWED_EMAILS` (who may sign in, by email; removing one signs that account out on its next request). These five are also in Vercel. `vercel env pull` overwrites `DATABASE_URL` with the literal `[SENSITIVE]`, and the failure looks like a network problem.
  - **Mentor** — `ANT_KEY` (the Claude API key the site's mentor routes use; also in Vercel). **Never rename it `ANTHROPIC_API_KEY`**: the content scripts would hand it to `claude -p`, which would then bill the key instead of the subscription.
  - **Push** — `NEXT_PUBLIC_VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` (the key pair that signs every notification; replacing it ends every device's subscription), `VAPID_SUBJECT` (the site's address, given to the push services). Also in Vercel (production) and the GitHub Actions secrets.
  - **Content scripts** — `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID` / `R2_SECRET_ACCESS_KEY` (a token scoped to Object Read & Write on this one bucket), `R2_BUCKET`, `R2_PUBLIC_BASE` (the custom domain, no trailing slash). **Never add these to Vercel**; the runtime uses none of them.
  - **Shadowing** — `AZURE_SPEECH_KEY` / `AZURE_SPEECH_REGION` (the Azure Speech resource that scores shadowing, on its free tier; also in Vercel).
  - **Mentor alarm** — `CRON_SECRET` (Vercel's cron sends it to `/api/cron/mentor-daily`), `GITHUB_DISPATCH_TOKEN` (a fine-grained token, Actions write on this repository only, with which that route starts `mentor-daily.yml` in the repository Vercel deploys from). Only in Vercel (production). With either unset the route does nothing.
  - **Dev only** — `NEXT_PUBLIC_DEV_LAN_HOST` (this Mac's name on your network, such as `my-mac.local`, so another device can open the dev server), `DEV_LAN_SIGN_IN` (`1` signs `<that host>:3001` in as the account last signed in with Google at `localhost:3001`; any device on the network then is that account). Off unless set. **Never add them to Vercel.**
- **The nightly mentor job reads five GitHub Actions secrets**: `CLAUDE_CODE_OAUTH_TOKEN` (the subscription token `claude -p` runs on; only there, never in `.env.local` or Vercel), `DATABASE_URL` and the three push variables. `daily.mjs` refuses to run when `ANTHROPIC_API_KEY` is set.
- Package manager is **pnpm**; never add a `vercel.json` `installCommand`.
- Approve new dependency build scripts in `pnpm.onlyBuiltDependencies`, never with a global bypass.
- **Two test runners, split by directory; never let either see the other's files.** `scripts/**/*.test.mjs` and `shared/**/*.test.mjs` → `node --test` with `node:assert/strict`, kept `.mjs`. `src/**/*.test.ts` → vitest, imported explicitly, no globals.
- Tests cover the pure modules (`scripts/lib/`, `src/lib/`, `shared/`) and the invariants of the shipped episode files; components are not tested. Full verification is `pnpm test` + `pnpm build` + `pnpm exec tsc --noEmit` + `pnpm lint` + a real browser.

## Hard rules

**The database holds the only copy of what someone saved**

- Twenty-four tables, with `accounts` (one row per account; `user_id` everywhere is its `id`) and `account_identities` (which sign-in provider's user is which account) first: `units` (what someone made), `knowledge_notes` (notes: consecutive caption lines and the reader's own words, kept apart from `units`), `episode_progress` (where the playhead was — disposable), `episode_completions` (the day someone said they were done with an episode), `episode_listening` (how long someone listened, and when), and the mentor's `sentence_analyses` (a cache of one paid answer per line), `mentor_messages` (follow-up questions and answers, kept for good), `model_calls` (the daily fuse count), `model_usage` (each mentor model call's tokens, cache included), `expression_links` (how saved expressions are related) and `expression_link_checks` (which expressions have been looked at for relations), `review_cards` (each expression's review schedule), `review_attempts` (every review answer and its grade), `mentor_notes` (the mentor's summaries), `learner_profile` (the mentor's judgement of each expression and kind of mistake, and the learning goal), `mentor_lessons` (each week's practice items), `mentor_sessions` and `mentor_chat_messages` (the main and practice sessions and their messages) and `mentor_practice_attempts` (practice answers, read only by the mentor), `push_subscriptions` (one row per device that turned notifications on), and `shadow_attempts` (every scored shadowing) with `shadow_originals` (each caption line's original audio scored once, shared by every account). Every table with a `user_id` cascades from `accounts`. Only progress is disposable. The rules in this block are about `units` unless they say otherwise.
- **Never run an unscoped write against it.** `user_id` is the account's id, so nothing in a row says whether a person or a test signed in as them wrote it: "clean up after the test" and "delete the collection" are the same statement.
- **Test cleanup is a snapshot diff**: read the row ids before the test, afterwards delete only ids not in that list. Never by table, by `user_id`, or by slug alone.
- A script that writes to the database and is not part of the shipped pipeline stays out of the repository and is deleted after use.
- **If a delete cannot name which rows it removes and why, ask first.**
- **`unitsQuery`, `notesQuery` and `exportRowsQuery` in `scripts/lib/unit-anchors.mjs` are the only read paths**, used by `check-units.mjs`, `resplit.mjs --check-units`, `retext.mjs` and `export-db.mjs`, all read-only by construction, and by `enrich.mjs` and `relink.mjs`. Use them instead of a one-off query.

**Builds**

- `pnpm dev` (`.next/dev`) and `pnpm build` (`.next`) may run concurrently.
- **Reach `pnpm dev` through `localhost`, or the https dev through `<NEXT_PUBLIC_DEV_LAN_HOST>:3001`.** Google sign-in returns to `localhost:3001`, so a session started at `127.0.0.1` is signed out there. A host missing from `allowedDevOrigins` in `next.config.ts` never hydrates: every reading taken there is void.
- **Kill a Next server by PID, never by pattern.** `pkill -f "next start"` matches nothing, and `pkill -f next-server` also kills `pnpm dev`. Find the owner with `lsof -nP -iTCP:<port> -sTCP:LISTEN`, kill that PID, and confirm the new listener's PID differs.
- **Ask which server a bug was seen on before measuring anything** — dev and production differ in double-invoke, hydration and mount timing.
- A new episode needs a fresh `pnpm build` to appear in production; in dev a refresh is enough.
- `next build` does not lint. Run `pnpm lint` separately.

## Code conventions

- Formatting and import order are whatever `.prettierrc` says, and `pnpm lint` fails on any violation. In `eslint.config.mjs`, `eslint-plugin-prettier/recommended` stays **after** the `eslint-config-next` entries.
- Comments and UI strings are English.
