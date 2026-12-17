---
name: apple-transcript
description: Fetch Apple Podcasts' own transcript of any episode — Apple's server-side speech recognition, with per-word times and speakers — through scripts/apple-transcript.mjs. Takes an ingested episode's slug, an Apple Podcasts episode link, or a bare trackId. Use when asked for "the Apple transcript", or for a third recognizer to compare captions against. Only on a Mac.
---

# Fetch Apple's transcript

```bash
node scripts/apple-transcript.mjs <slug>                                 # → public/podcast-folder/<slug>/index.apple.ttml
node scripts/apple-transcript.mjs "<podcasts.apple.com/…?i=<trackId>>"   # any episode, plain text to stdout
node scripts/apple-transcript.mjs <trackId> --format json --out <file>   # ttml | json | text
```

An existing `index.apple.ttml` is left alone unless `--force`.

`scripts/caption-check.mjs` fetches it by itself when it is missing, and carries on without it when
the fetch fails. Apple is one of its two recognizers beside YouTube.

## How it works, so you can tell what broke

1. `scripts/native/apple-token.m` is compiled once with `clang` into `~/.cache/voxbatim/`. It
   calls macOS **private** frameworks (`AMSMescal`, FairPlay signing) to sign a request to Apple's token
   service, which answers with a bearer JWT. No Apple ID is involved. This is not a public API and Apple may
   object to it or break it at any time: use it at your own risk.
2. The token is cached at `~/.cache/voxbatim/apple-podcasts-token` (mode 0600) until an hour
   before its `exp`, about 30 days. A 401 fetches a new one once.
3. `amp-api.podcasts.apple.com/v1/catalog/<storefront>/podcast-episodes/<trackId>/transcripts` returns
   a signed TTML URL, which is downloaded and parsed by `scripts/lib/apple-transcript.mjs`.

| Failure | Meaning |
|---|---|
| `missing private classes: …` | A macOS update moved Apple's frameworks. The helper is the thing to fix |
| `Token helper failed` / `token service: HTTP …` | Signing or the token service changed |
| `404 40403 No related resources` | No such episode in that storefront, or no transcript yet |
| `Unexpected TTML: …` | Apple changed the file's shape. The parser refuses rather than guesses; extend it with tests |

## Rules

- **Never print the token, and never put it in a file outside `~/.cache/voxbatim/`.**
- **Do not reach for `getscript` (PyPI) as a shortcut.** It is where this method came from, and by
  default it uploads every transcript it fetches to a third-party site.
- **`index.apple.ttml` is never committed.** It is gitignored, and anything committed under `public/` is
  served by production once deployed.
- **It is a reference, never captions.** Apple transcribed its own copy of the audio, not the bytes
  this project serves, so it cannot satisfy "the bytes transcribed == the bytes served".
- **Check the timeline before using a timestamp.** The script compares Apple's `body dur` with the
  episode's delivered duration and warns past 2s: Apple heard a different dynamic-ad delivery, so its
  times are off ours even though its text is still comparable.

## Reading a comparison against `index.csv`

Measured on one hour-long interview, against YouTube's `en-orig` as well:

- **Most disagreements are Apple's style, not whisper's errors.** Apple writes clean verbatim: it drops
  `like`, `you know`, `so`, false starts and repeated words, and sometimes backchannels. 146 of 212
  disagreements were Apple alone against whisper and YouTube.
- **Apple and YouTube agreeing against whisper is evidence, not a verdict.** Of 19 such spots, whisper
  was right in 4: `hole` in a golf story (both heard `whole`), `agent` in a talk about agents (both heard
  `Asian`), `an engineer`, and a `tell me` Apple swallowed. Read the line, its neighbours and its
  translation before proposing anything. A homophone fools every recognizer equally.
- **Words only Apple has are the one thing no other check sees.** Whisper dropped a whole interjection
  from the host there, and Apple and YouTube both had it. A missing caption line is not inserted,
  so report it and stop there. `caption-check.mjs` lists these as `onlyApple`.
- Corrections still go through `scripts/retext.mjs` and its dry run, and a corrected line's translation
  is moved unless `--drop-translation` is passed. When the old Chinese followed the misheard word, pass
  it and run `scripts/translate.mjs` afterwards.
- The user is learning English with this app. Settle a disagreement from Apple, YouTube, the
  translation and the context; never ask them to tell words apart by ear.
