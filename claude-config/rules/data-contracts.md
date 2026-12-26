---
paths:
  - "scripts/**"
  - "src/**"
  - "public/podcast-folder/**"
  - "shared/**"
---

## Caption timing and text the player depends on

- **A gap between caption lines must stay ≤ 1.5s** — gap-skip seeks across it and would discard audible content. Where a real pause sits between two lines, give them a **shared instant** instead of a gap. A retimed episode has no gaps at all: `retime.ts` ends each line where the next one starts.
- **Rejoining the rendered parts must reproduce `index.csv` byte for byte, whitespace included.** What a reader copies out of a caption must be the caption as written.
- **Every word must be timed inside its own line**, or it can never light; `episode-data.test.ts` enforces it with no tolerance. `words.ts` and `apple-words.ts` can each leave that state and `retime.ts` fixes it — never run either without `retime.ts` after it.
- **`t_dtw` is where a word ends**: a word's start is the previous word's `t_dtw`, and a multi-token word takes its last token's.

## Data contracts

**`index.csv`** — semicolon-separated, header `Start Timestamp;End Timestamp;Transcript`, text field quoted with inner quotes doubled. **No trailing newline.** Timestamps are `HH:MM:SS.mmm` with a required fractional part; parse milliseconds from the raw string, never via `parseInt`.

**`index.json` (per episode)** — `slug` / `name` / `url` / `description` / `imageURL` / `audioURL` / `sourceAudioURL` / `sourceImageURL` / `durationSeconds` / `whisperPrompt`.

- **`audioURL` is required, has no fallback, and is never hand-edited.** `push-audio.ts`, `retrim.ts` and `align.ts` write it, and only after the object is verified present. It is an absolute R2 URL, `R2_PUBLIC_BASE` + `audioKey(slug, md5)`: every version of the audio gets a new key, never the old one overwritten. Scripts find the object from `audioURL`, never from the slug.
- `imageURL` is a relative path into `public/`.
- `sourceImageURL` and `sourceAudioURL` are **provenance only — never render or play from either.**
- `whisperPrompt` is the exact prompt the transcript was decoded under, built by `scripts/lib/whisper-prompt.ts`. It is a decoding input, not a label; never edit it.
- `whisperRestarts`, present only when ingest restarted a decode that ran away: the seconds on the delivered timeline whisper restarted at (`-ot`). With `whisperPrompt` it is what re-derives `index.source.vtt`; never edit it.

Ad-trimmed episodes add:

| Field | Meaning |
|---|---|
| `adCuts` | `[[start, end], …]` removed from the **delivered** timeline — DAI ads, cut sponsor reads *and* edge dead air. Invalid after re-downloading |
| `sourceDurationSeconds` | Delivered duration. What `index.source.vtt` corresponds to — not `durationSeconds` |

**`sourceDurationSeconds − Σ adCuts` must equal `durationSeconds`.** The delivered audio is gone and this is the only record of what was removed.

Three timelines, keep them straight:

| File | Timeline |
|---|---|
| `index.mp3`, `index.csv` | trimmed |
| `index.source.vtt` | untrimmed |
| `index.words.json` | **neither — relative to each sentence's own start** |

Convert with `shiftSeconds` / `keepRanges` in `scripts/lib/ad-cuts.ts`.

**`index.words.json`** — `{ whisperModel, dtwPreset, words: { "<English sentence>": [0, 470, 900, …] }, repeats?: { "<sentence said more than once>": [[0, 210], null, …] }, apple?: { "<sentence>": true, "<sentence said more than once>": [1, …] } }`.

- **Milliseconds from that sentence's own `startTime`, one integer per whitespace-separated word**, non-decreasing. Because they are relative, a constant shift of `index.csv` (an edge trim, a re-trim) leaves them valid.
- **Never run `align.ts --snap` on an episode that has word times** — it undoes `retime.ts` and invalidates the offsets. Edge trimming stays safe; `--no-snap` is the flag.
- Written by `words.ts` and `apple-words.ts`, neither of which touches `index.csv`; rebased by `retime.ts`, which rewrites timestamps and never text, and by `retrim.ts --trimmed-cut` for the lines a cut runs through.
- **`apple` marks the lines whose times come from Apple's transcript rather than whisper**: `true` for a line said once, the 0-based occurrences for a repeated one. `apple-words.ts` adds them only on lines whisper left untimed, whose first word whisper gave no length (Apple opening them ≥0.2s earlier), or whose last words whisper put on one time (Apple's last word ≥0.2s later), and only when Apple's audio is our delivery or its words align with ours stretch by stretch (`appleOnOurClock` in `scripts/lib/apple-transcript.ts`). A line where it only spread middle words whisper put on one time keeps whisper's start and end and is not marked. `src/` never reads it.
- **Partial is legal**: a sentence the alignment declined has no entry and renders whole. Never invent times for it.
- **A line whose text repeats another line's is never in `words`; it goes in `repeats`, one entry per occurrence in file order, `null` for one that did not align.** Repeated lines are excluded from the coverage denominator.
- Below 90% coverage `words.ts` writes nothing.
- **"What counts as a word" is implemented twice** — `splitWords` in `scripts/lib/align-words.ts` and the split in `src/lib/caption-words.ts` — and the two must agree. If they drift the suite stays green while word highlighting silently disappears.

**`index.json` (list)** — array with `id` (incrementing) / `date` (`M/D/YYYY`) / `duration` (display string, `"25m"`) / `durationSeconds` / `publisher` / `channelSlug` / `channelImageURL` / `channelHost` / `description` / `imageBlur` / `channelImageBlur`.

- **`id` is never reused**: a new episode takes one past the largest id the list has ever had in git history (`nextEpisodeId` / `usedMaxId`), because a shared `/p/<id>` link outlives the episode it named.

- `description` is the start of Apple's episode description, cut at about 160 characters, often mid-sentence. Only the mentor reads it, and is told it is cut.

- `channelHost` is Apple's `artistName` for the show, as given (sometimes a network, not a person), written by `ingest.ts` and backfilled by `fetch-channel-art.ts`; required as a string, and an empty one is not shown.

- **`imageBlur` (every row) and `channelImageBlur` (every row with `channelImageURL`) are each cover's 4×4 color grid, 96 lowercase hex characters**, which the site draws as the cover's blurred placeholder (`blurPlaceholder`, `shared/cover-blur.ts`). Written by `ingest.ts`, `fetch-channel-art.ts` and `fetch-covers.ts`; `cover-blurs.ts` recomputes every row.

- **`durationSeconds` is required on every row** — the same `ffprobe` measurement `duration` is rounded from. Without it `ListenPill` renders no play control.
- `channelImageURL` is the show's own artwork at `/channel-art/<channelSlug>.jpg`, **never under `public/podcast-folder/`**. `groupByChannel` takes the first entry that carries one and falls back to the newest cover; do not read it from `episodes[0]`.
- **`channelSlug` is written once by `channelSlugFor` and reused, never re-derived** from the publisher name.
- **A pure function both `scripts/` and `src/` use lives once, in `shared/*.ts`**, imported with its `.ts` extension (a JSON beside it `with { type: "json" }`) and tested in `shared/*.test.ts`. `shared/` imports only files beside it (lint).

**The learner's language and where their day starts are `shared/settings.json`.** `language` is read only through `shared/language.ts` (`LEARNER_LANGUAGE` for `lang`, `TRANSLATION_FILE`, `HAS_TRANSLATION`, `IS_CHINESE`), chosen before the first episode and never changed after; `utcOffset` (whole hours) only through `shared/day.ts` (`dayKey`, `dayStartOf`, `LEARNER_OFFSET`, `LEARNER_ZONE`, `LEARNER_UTC`), and no other file under `src/`, `shared/`, `scripts/lib/` or `scripts/mentor/` holds an offset. `_zh` / `Zh` names hold that language. A prompt says `{{language}}` and marks what only some languages need with `<<zh|…>>` or `<<!zh|…>>`; `promptText` fills them in.

**Files per episode** in `public/podcast-folder/<slug>/`:

| File | Purpose |
|---|---|
| `index.mp3` | Self-hosted audio. **In Cloudflare R2 at the key `audioURL` names; the local file is a gitignored working copy** |
| `index.untrimmed.mp3` | The audio before a sponsor read, or a DAI ad `ad-check.ts` found, was cut, kept on this machine only (gitignored) for undoing a wrong cut; once the old R2 key is deleted, the only original |
| `index.jpg` | Cover art, 600×600, committed |
| `index.csv` | Sentence-level captions |
| `index.<language>.json` | Translations into the learner's language (`TRANSLATION_FILE`; `index.zh.json` when `shared/settings.json`'s `language` is `zh`), **keyed by the English sentence**, plus `glossary` (term → fixed rendering; only `--force` regenerates it). Optional |
| `index.<language>.partial.json` | `translate.ts`' crash-recovery sidecar for the translation file. Gitignored, transient, the only per-episode file allowed to be incomplete |
| `index.words.json` | Word-level timestamps, **keyed by the English sentence**. Optional and partial by design |
| `index.source.vtt` | Raw transcript, kept so sentences can be re-split without whisper. After a restart, whisper's outputs joined at each `whisperRestarts` point |
| `index.json` | Per-episode metadata |

Cover art is downloaded at ingest and served from `public/` — **never hotlink `mzstatic.com`.** Rewrite an Apple artwork URL only through `coverArtURL` in `scripts/lib/cover-art.ts`, never with a string replace. The stored source stays ≥ 384px. Covers render with `quality={90}`, which needs `images.qualities` in `next.config.ts`.
