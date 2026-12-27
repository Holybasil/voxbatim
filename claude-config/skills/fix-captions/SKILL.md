---
name: fix-captions
description: Find and correct words whisper misheard in an episode's captions. Runs scripts/caption-check.ts, which compares the captions with YouTube's and Apple Podcasts' own speech recognition and has Claude read each line beside its translation into the learner's language, then applies Claude's proposals in one retext.ts --batch run without asking the user. New episodes are corrected by scripts/add-episode.ts; use this on an episode that is already live, or when asked to "fix captions".
---

# Fix misheard captions

The user is learning English with this app. **They cannot tell close words apart by ear, and must
never be asked to.** What decides a correction is evidence that does not come from whisper:
YouTube's and Apple's own speech recognition of the same episode, and Claude's reading of the line in
context beside its translation, when it has one.

**The user is not asked about corrections at all.** So `ask` lines are applied with Claude's proposal like `auto`
lines, and the report lists them separately so they can be reviewed afterwards.

Read `.claude/rules/pipeline.md` and `.claude/rules/data-contracts.md` first; running a script does not
load them. Run everything from the repository root. `REPORT` below is
`routine/captions/$(date +%F)-<slug>.md` (`library` in place of the slug for a run over every
episode), and `<scratch>` is the scratchpad directory.

**The translation file** below is `public/podcast-folder/<slug>/index.<language>.json`, where `<language>` is the
`language` in `shared/settings.json`: read it there before you start. `zh` in the scripts' output and field names means
the translation in that language, whatever it is. When the language is English (`en`, `en-GB`) there is no such file:
skip every step about translations.

## 1. Start the report

Write `REPORT` first, with `Status: in progress` and the slugs. Anything that opens it in the meantime, such
as "continue last night's episode", has to be able to see that this run has not finished.

## 2. Check

```bash
node scripts/caption-check.ts <slug...> --json > <scratch>/captions.json 2> <scratch>/captions.err
```

Run it **once**, in the background, and wait for its completion notice without checking on it. It
calls `claude -p` and spends subscription allowance. A non-zero exit means some batch failed three
times; `stats.uncheckedLines` says how many lines went unchecked. Process the rest anyway and put the
count in the report.

Every line in `episodes[].lines[]` has a `verdict`: `auto` (a recognizer agrees with Claude), `ask`
(they disagree, nothing covers the line, or the change is only case, hyphen or spacing), `manual`
(retext would refuse it) or `drop`. `to` is Claude's proposal, the same text as `alternatives[0]`.

## 3. Apply Claude's proposals, in one batch per episode

For each slug, build the batch from every `auto` and `ask` line:

```bash
jq --arg s <slug> '[.episodes[] | select(.slug == $s) | .lines[]
  | select(.verdict == "auto" or .verdict == "ask")
  | {line, from: .text, to, dropTranslation: .zhFollows}]' <scratch>/captions.json > <scratch>/<slug>.batch.json
```

Dry-run it:

```bash
node --env-file=.env.local scripts/retext.ts <slug> --batch <scratch>/<slug>.batch.json [--unchecked-ok]
```

- Pass `--unchecked-ok` **only** when `git cat-file -e HEAD:public/podcast-folder/<slug>/index.csv`
  fails: the episode has never been committed, so nobody can have saved anything from it. On an
  episode already live, a saved-expression check that could not run means nothing is applied; say so
  in the report.
- Read every `zh kept` line once. If a kept translation renders the misheard word, set that entry's
  `dropTranslation` to `true` in the batch file; if a `zh dropped` line's old translation was plainly
  right, set it to `false`. Edit the file, do not rebuild it.
- `⚠ orphan`: this correction would detach a saved expression. It is never applied and never asked;
  it goes in the report under "Waiting for you" with the line and the saved text.
- `✗ refused`: retext cannot express it (the text is no longer unique, or the line moved). It goes in
  the report beside the `manual` lines.

Then the same command with `--apply`. It writes `index.csv`, the translation file and `index.words.json`
once and prints what has to run next.

## 4. Repair what the corrections dropped, once

After every episode's batch is applied:

- Any translation dropped: `node scripts/translate.ts <slug>`. It translates only the missing lines.
- Any word times dropped: `node scripts/words.ts <slug> --fill`, then
  `node scripts/apple-words.ts <slug> --dry-run`, then `node scripts/retime.ts <slug> --dry-run`.
  On a new episode apply both directly; on a live one the move count, median and largest go in the
  report and the user decides.
- Then `pnpm test:scripts`. If it goes red, stop and report the failure. Do not undo it by editing
  files.

## 5. Finish the report

Pull everything the report needs in one call:

```bash
jq -c '.episodes[] | {slug, name,
  youtube: (.youtube.url // ("none: " + (.youtubeProblem // "?"))),
  apple: (if .apple then "\(.apple.sentences) sentences" else "none: " + (.appleProblem // "?") end),
  covered: (.stats.sources | map_values(.coveredLines)), lines: .stats.lines, unchecked: .stats.uncheckedLines,
  counts: (.stats | {auto, ask, manual, dropped}), tokens,
  corrections: [.lines[] | select(.verdict == "auto" or .verdict == "ask") | {line, time, verdict,
    changes: [.items[] | select(.verdict != "drop") | "\(.span) → \(.replacement) | YT \(.sources.youtube.support // "none") \((.sources.youtube.heard // []) | join(" ")) | Apple \(.sources.apple.support // "none") \((.sources.apple.heard // []) | join(" "))"]}],
  manual: [.lines[] | select(.verdict == "manual") | {line, text, problem}],
  unreviewed, onlyApple, untranscribed, untranscribedProblem}' <scratch>/captions.json
```

Rewrite `REPORT` with `Status: done`. Include:

- The YouTube video used, or why there was none. The same for Apple's transcript.
- Every applied `auto` correction: line, before → after, and which sources agreed.
- **Applied on Claude's word alone, without asking**: every applied `ask` line, with what YouTube and Apple heard there
  (`same as the caption` for `silent`, `not covered` for `none`) and Claude's reason. Apple writes clean verbatim, so
  "Apple has no such word here" beside a filler is only its style; say so when it is the only thing behind a
  deletion. End the section with how to undo one:
  `node --env-file=.env.local scripts/retext.ts <slug> --line <line> --from "<after>" --to "<before>"`.
- **Waiting for you**: every `orphan` from step 3, and anything not applied because the saved-expression check
  could not run on a live episode. Nothing here is asked; the user reads it in the report.
- Which translations were dropped and re-translated, and any `words.ts --fill` / retime run.
- `unreviewed[]`, headed **Recorded only**: spots where YouTube and Apple heard the same thing, against
  the caption, and the second pass kept the caption. Give each one with `kept`, Claude's reason (a
  homophone that does not fit, a writing-only difference, a filler, a word the sentence needs). A
  `proposed` means Claude wanted that change but was not sure enough: low confidence, or a deletion
  below high. `kept: null` means Claude gave no answer for that spot. Nothing here is applied.
- `onlyApple[]`, headed **Recorded only**: words Apple has that the captions do not. A missing caption
  line is not inserted.
- `untranscribed[]`, headed **Sound without captions**: each stretch with its verdict. `missing`: Apple has
  words there that the captions lack, quoted in `heard`. `mistimed`: Apple's words there
  are already in a neighbouring line, timed elsewhere. `no-speech`: Apple has no word there by its own
  clock, so it is music or an intro. `nothing-missing`: Apple's audio is a different delivery, and its
  text runs straight from the line before to the line after; music and a mistimed neighbour look the
  same from there. `unknown`, with `reason`. `null` with `untranscribedProblem` means the check did not
  run. None of these is asked here; `add-episode` sends the clip for an `unknown`.
- `manual` lines and `refused` entries, with the reason.
- The number dropped.
- The tokens used, from `tokens`: all prompt tokens with the cached part, and the output. Never a
  dollar figure. The CLI prices calls at API list prices, and the subscription bills nothing per call.

## 6. Publish — only an episode that is already live

```bash
git cat-file -e HEAD:public/podcast-folder/<slug>/index.csv
```

- **It exists:** the episode is in production. Commit only that episode's `index.csv`,
  translation file and `index.words.json`, as `fix(captions): <n> words whisper misheard in <name>`,
  and push without asking: Vercel deploys the push.
- **It does not:** it is tonight's new episode, still waiting for its own commit. Ask nothing; the
  report says the corrections are local and go in with the episode.

## Never

- Never change a caption except through `retext.ts`.
- Never ask the user about a correction, and never send a push about corrections. The report is where
  they see them.
- Never apply a correction `retext.ts --batch` marked `orphan`, and never pass `--unchecked-ok` for an
  episode that is already committed.
- Never ask the user which word was said, or send them audio to judge. Coarse questions about
  ad seams belong to `add-episode`, not here.
- Never collapse a repeated phrase unless both detectors agree: the phrase repeats 3+ times back to
  back, **and** the line's speaking rate is above the episode's own p95. Rate alone is noise on short
  lines. Repeats with punctuation between them (`it was, it was, it was`) are the speaker, not whisper.
- Never write ad-hoc `node -e` over `captions.json`; the two `jq` commands above carry everything this
  skill needs.
- Never tell the user the captions are now correct. Say what was checked: which lines YouTube and
  Apple covered, and how many lines were left unchecked.
