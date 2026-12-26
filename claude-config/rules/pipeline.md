---
paths:
  - "scripts/**"
  - "public/podcast-folder/**"
---

## Content scripts

**Adding an episode has a skill, `add-episode`, and one script: `node scripts/add-episode.ts <url | slug>`**, which chains the steps below; run it again with the slug to resume. Asked in a session, run it there; `./scripts/routine/new-episode.sh` starts only the scheduled evening routine, a tmux session that picks an episode and then runs the same script.

Each script documents its flags in its header. **On an episode already committed, dry-run anything that writes and read every change** — `--dry-run`, or no `--apply` for `retext.ts` / `resplit.ts`. On a new episode `add-episode.ts` applies `retime.ts` without one.

| Script | Does |
|---|---|
| `ingest.ts` | Download, transcribe (restarting whisper two seconds before a decode that ran away, at most twice), trim DAI ads, split. Uploads, translates and times nothing. Needs `ffmpeg`, `whisper-cli` and `~/.whisper-models/ggml-large-v3-turbo.bin` |
| `sponsors.ts` | Find host-read sponsor reads through `claude -p` and decide which to cut → `routine/runs/<slug>/sponsors.json`, each edge moved onto the pause around it with `whisper-cli` and the same model. `--replan` places the cuts again without `claude -p`. Read-only |
| `ad-check.ts` | Check our own copy for ads when DAI is suspected and nothing was cut: ad phrases, web addresses and silent edges in the captions, and Apple's ads against our lines. `--propose` places the cuts on pauses and says whether `retrim.ts --cut` may make them; with `--shipped`, on a shipped episode's current `index.csv`, whether `retrim.ts --sponsors` may, writing `routine/runs/<slug>/ad-sponsors.json` (a range may start at a word, `545:This-551`); `--verdict` writes `routine/runs/<slug>/ad-check.json`, which `add-episode.ts` reads on resume |
| `retrim.ts` | Trim ads from an already-ingested episode. Refuses one with `adCuts` unless `--force`; `--trimmed-cut` cuts more from one already trimmed, on its trimmed timeline, keeping its captions; `--sponsors` does that for `sponsors.json` or `ad-sponsors.json`, removing the read's caption lines whole, and refuses a plan whose joined lines no longer read as it says or whose `audio.md5` is not the current `index.mp3`. Needs `whisper-cli` and the same model to move seams onto the audio |
| `align.ts` | Cut edge dead air; move switch points onto measured silence. `--check` reports only |
| `words.ts` | Word timestamps → `index.words.json`. A line that did not match, between two that did, takes the words heard between them that are spelled alike (4+ letters, same first letter, one letter off). Never rewrites `index.csv` |
| `apple-words.ts` | Time the lines `words.ts` left untimed from Apple's transcript, retime the lines whose first word whisper gave no length when Apple opens them ≥0.2s earlier, and the lines whose last words whisper put on one time when Apple's last word comes ≥0.2s later, when Apple's words can be put on our clock (`appleOnOurClock`); also spreads words whisper put on one time in the middle of a line over Apple's times when they spread ≥0.2s, without marking the line `apple`. Never uses Apple on a line whose words Apple fits into under 80ms each. `--skip <line,…>` leaves lines as they are. Run before `retime.ts` |
| `retime.ts` | Move caption boundaries onto those word times. Timestamps only. **Run after `words.ts`** |
| `retext.ts` | Correct a misheard word in one line. Text only. Dry run unless `--apply`; needs `--env-file=.env.local` |
| `resplit.ts` | Re-split captions under the current splitting rule. Never changes text. Dry run unless `--apply`; `--check-units` needs `--env-file=.env.local` |
| `translate.ts` | Translate what is missing into `index.<language>.json` (`TRANSLATION_FILE`; `index.zh.json` when `language` is `zh`) |
| `routine/night-usage.ts` | Tokens one evening session used, how long it ran and how long it waited for an answer. `<session-id>` is in `routine/new-episode/<night>/session.txt` (written by `new-episode.sh`). Read-only |
| `check-units.ts` | Verify every saved expression, and every review answer, analysis and follow-up tied to a line, still points at one; list notes whose lines are gone without failing on them. Read-only |
| `export-db.ts` | `--json` copies every table readers made to stdout. Read-only; the only export of the database |
| `enrich.ts` | Analyse saved expressions that have no analysis yet, through `claude -p`, so saves made without `ANT_KEY` get theirs. `--dry-run --out <dir>` writes a report; `--apply --confirm <rows>` writes exactly what the report proposes, only after the person running it has read and approved the report (ask first); needs `--env-file=.env.local` |
| `relink.ts` | Find the relations between all saved expressions again, through `claude -p` (generate, then review). `--dry-run --out <dir>` writes a report; `--apply --confirm <rows>` backs up with `export-db.ts`, deletes only the old relations the report names and writes the rest, only after the person running it has read and approved the report (ask first). Later saves are linked each night by `scripts/mentor/daily.ts`; needs `--env-file=.env.local` |
| `spot-check.ts` | ~20 caption lines worth checking by ear |
| `caption-check.ts` | Compare captions with YouTube's and Apple's recognition (the `fix-captions` skill) |
| `push-audio.ts` / `pull-audio.ts` | Upload audio to R2 and write `audioURL` / fetch what `audioURL` names after a fresh clone or to roll back |
| `fetch-covers.ts` / `fetch-channel-art.ts` | Backfill episode covers / channel artwork |
| `cover-blurs.ts` | Recompute every cover's placeholder grid in the list from the files in `public/` |

- **`spot-check.ts` narrows "needs ears" to about twenty lines; it does not replace them. A list where nothing fired is not a statement that the captions are correct**, and must never be reported as one.
- `translate.ts` and `caption-check.ts` run the logged-in `claude` CLI. **Never add an API-key path or `@anthropic-ai/sdk` to make them run in CI.**
- iTunes lookups resolve an episode through the show's episode list, never by looking up an episode ID directly.

## Audio and transcripts

- **Never hotlink publisher audio.** Download it, rewrite its header, transcribe that file, serve that same file: **the bytes transcribed == the bytes served.**
- `durationSeconds` always comes from `ffprobe`, never from the feed.
- **Audio lives in Cloudflare R2, which is the copy of record; the local `index.mp3` is a gitignored working copy.** A fresh clone needs `pull-audio.ts --all` before `align.ts` or `retrim.ts` can run. Recovery from a bad trim, while the old object is still in R2: `git checkout -- public/podcast-folder/<slug>/ public/podcast-folder/index.json`, then `pull-audio.ts <slug> --force` (the trim moved `audioURL` to a new key).
- **Restoring an episode cut by `retrim.ts --sponsors`, or by the `retrim.ts --cut` `ad-check.ts --propose` printed**: `git checkout <commit before the cut> -- public/podcast-folder/<slug>/`, put its row in `public/podcast-folder/index.json` back from the same commit, copy `index.untrimmed.mp3` over `index.mp3`, then `push-audio.ts <slug> --force`. An episode cut more than once keeps the `index.untrimmed.mp3` from before its first cut: restore its audio from the old R2 key with `pull-audio.ts <slug> --force` instead. Delete an object nothing points to with `deleteObject` (`scripts/lib/r2.ts`), after `headObject` shows the one `audioURL` names is there.
- A worktree has no `index.apple.ttml` (gitignored): copy them from the main checkout before running a script that reads Apple transcripts there.
- The reading path depends on R2 being reachable. Weigh that before adding a second such dependency.
- Captions always come from whisper, never from a publisher transcript.

## Ad trimming

- Ads are cut from the audio and the captions **together**. When the self-check in `ingest.ts` / `retrim.ts` fails the trim is abandoned; never write a partially-correct result.
- No `<podcast:transcript>` in the feed → `--cut`.
- **A host-read sponsor read is not DAI.** Its range comes from Claude reading the captions and Apple's transcript (`sponsors.ts`, or `ad-check.ts --propose --shipped` for one left in a shipped episode), each edge then moved onto the pause whisper and silence detection find beside the sentence it joins, never from listening; only paid reads are cut, self-promotion and sponsor roll calls are listed and kept. DAI ranges come from the publisher transcript, or from `ad-check.ts --propose` on our own captions.
- **Never backfill by re-running `ingest.ts`**; `retrim.ts` works on the local files. `adCuts` is bound to one download — never reuse it.

## Sentence splitting

- **A sentence is one caption line, however long.** The only forced break is 600 characters / 45 seconds. **A period followed by a lowercase word does not end a sentence** (`endsSentence` in `scripts/lib/vtt-to-sentences.ts`).
- `vtt-to-sentences.ts` stays pure — no network, no filesystem. Never interpolate time across a gap between cues. Iterate on splitting rules offline against `index.source.vtt`; do not re-run whisper.
- **Re-split a shipped episode only with `resplit.ts`, which works from `index.csv`, never from `index.source.vtt`** — re-deriving from the VTT loses words that sat inside `adCuts` or the edge trim. Joining the new lines must reproduce the old ones byte for byte.
- **Correct a misheard word only with `retext.ts`, never by hand.** A caption's text is the key to the translation file, `index.words.json` and `units.sentence_text` at once; `retext.ts` moves the first two and reports the third, and warns about notes (`knowledge_notes`) whose lines it would lose. Keep the translation unless it followed the misheard word (`--drop-translation`).
- **Re-split with `--check-units`, then confirm with `check-units.ts` while the re-split is still undoable.** An orphaned saved expression is silent everywhere, and no test in this repository can catch it. **Neither check repairs anything** — an orphan's new home is a candidate for a human to confirm. `--check-units` never becomes fatal, because the pipeline must run with Neon unreachable; `check-units.ts` never writes.

## Aligning captions to audio (`align.ts`)

- **Always `--dry-run` first and read every move** — silence says where speech pauses, never whose speech it was.
- Dead air is trimmed only at the **file edges**; silence in the body is a real pause.
- `ingest.ts` never aligns.

## Translations (`translate.ts`)

- The translation file is keyed by the **English sentence text, never by line number**, and written all-or-nothing.
- `episode-data.test.ts` goes red when sentences are re-split; that is the design. Re-run `translate.ts`, which translates only the difference.
- Translate after `retext.ts` has corrected the captions, never before.
