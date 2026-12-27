---
name: add-episode
description: Add a new episode to this podcast reader from an Apple Podcasts episode link, and handle what scripts/add-episode.ts hands back for judgement — DAI ads left in, a failed step. Asked in a session, run scripts/add-episode.ts there; scripts/routine/new-episode.sh is only the scheduled evening routine. Use when asked to add or ingest an episode — "add an episode", "ingest this podcast" — usually with a podcasts.apple.com episode link, and when the evening prompt points here for what the summary hands back. A link or an episode title on its own is not that request, and neither is asking for an episode's transcript (that is apple-transcript).
---

# Add an episode

Read `.claude/rules/pipeline.md` and `.claude/rules/data-contracts.md` first. They load only when a session reads a file under `scripts/` or `public/podcast-folder/`, and running a script does not count.

**The translation file** below is `public/podcast-folder/<slug>/index.<language>.json`, where `<language>` is the `language` in `shared/settings.json`: read it there. When that is English (`en`, `en-GB`) there is no such file and nothing is translated.

## 1. Two ways in

**Asked in a session to add an episode, add it in that session:**

```bash
node scripts/add-episode.ts "<apple-podcasts-episode-url>"
```

The link must carry `?i=<trackId>`; without it the link is the show, not an episode. `.claude/settings.json` lets this script and the fixing scripts below run without asking; anything else asks. **Run each repository script as its own Bash call, `node scripts/<name>.ts <slug> …` or `node --env-file=.env.local scripts/<name>.ts …`, with the slug written out: no shell variables, no `;` or `&&` chains, no heredocs.** So read logs and JSON with Read, which never asks (`.claude/settings.json` also allows `grep`, and the evening routine `tail -n 30`), never with `cat`, `node -e` or a pipeline; write a batch file (`retext.ts --batch`) with Write; and hear a stretch of audio with `node scripts/hear.ts <slug> <from> <to>`, never with ffmpeg or whisper-cli. `index.apple.ttml` and `index.whisper-words.json` are each a single line too long for Read: search them with `grep -o -E` naming the file, such as `grep -o -E "the next thing we tried.{0,400}" public/podcast-folder/<slug>/index.apple.ttml`, and pipe that into `sed`, `tr` or `head` only if you must; never hand `sed` the file itself. Run it in the background and end the turn: a run outlasts any foreground command. Do not check progress, tail or sleep; wait for the completion notice, then Read only `routine/runs/<slug>/summary.json`, the summary it printed last, and act on it by §2 to §4 until it has committed. Then tell the user in one reply what the report's `<!-- Claude: … -->` placeholders ask for (how far it got, the lines you read and what you changed); those placeholders are filled only in the evening routine. Push only when the user asks.

**The scheduled evening routine** runs `./scripts/routine/new-episode.sh` with no link. It starts a Claude session in tmux, reachable from the phone through Remote Control, which follows `.claude/routine/local-task-prompt.md`: it picks three candidates, adds the chosen one by this skill, fills the report and publishes. Its summary is in that night's folder instead.

## 2. What the script does, and what it hands back

`node scripts/add-episode.ts <url | slug>` runs ingest, fetches Apple's transcript, has Claude find the host-read sponsor reads, cuts the paid ones and then edge silence of 5s or more (never into a caption line or a word Apple heard), uploads to R2 once, times the words, checks and corrects the captions, retimes, translates the corrected captions, runs the tests and the spot check, commits, and writes the numbers and tables of both reports. It prints a JSON summary last. Its logs are in `routine/runs/<slug>/`; read one only when the summary names that step (in `stoppedAt`, `waitingOn` or a step's `notes`), and §5 says what else a root cause may need.

**Host-read sponsor reads are not DAI** and are in every copy of the audio. The `sponsors` step has Claude read the captions beside Apple's transcript; `trim` cuts the paid reads it is sure of (between the episode sentence before and the one after, on Apple's word times) without anyone listening, and lists self-promotion and sponsor roll calls uncut. Without Apple's transcript of this very audio (DAI shows often get another version) nothing is cut, only listed. The report's Sponsor reads line gives each one; nothing is handed back. A cut episode keeps its audio from before the cut as `index.untrimmed.mp3` beside `index.mp3`.

Running it again with the slug resumes it. **A resume means whatever it handed back has been dealt with**: steps waiting on a judgement are marked resolved, failed steps run again, and the tests run again before the commit. The one exception is a decode that ran away (§3): the script refuses to resume it. It commits only when the tests pass and nothing is waiting; never `git add` or `git commit` its files yourself.

**`read` in the summary** (`read N translation / fragment / seam lines` in `waitingOn`): read `read.md` beside the summary (the summary's `readFile`), which gives each of those lines with two either side, their times and translations, and what Apple and the second whisper pass heard over the line; never scan `index.csv` or the translation file for them, nor grep the transcripts. Where a translation is wrong, change its entry in the translation file (the key is the English sentence). A line whose reason has `ad-seam` sits beside a seam: see whether ad words are left in the captions or a sentence breaks off, and only record it; never touch the audio. Keep what you found and did, since a resume rewrites `report.md`. Then resume.

## 3. `stoppedAt`

| Step | Status | Meaning | What to do |
|---|---|---|---|
| `ingest` | `needs-judgment`, "decode ran away" | **whisper's decode ran away** (most lines start with one `Name: `) and restarting it did not help. The captions are unusable, and the ads were searched for in them | **Stop and park it (§4); the script refuses to resume it.** This row wins over "ads not cut" in the same entry: never run the ad check of §3a on it. The only way out is giving the episode up: `git branch -D parked/<slug>`; move what is left in `public/podcast-folder/<slug>/` to the Trash (and, if parking failed, take its row out of `public/podcast-folder/index.json`); add `{ trackId, show, title, declinedAt }` to `.claude/routine/declined.json`, the trackId being the `i=` of its Apple link, or the nightly pick offers it again |
| `ingest` | `needs-judgment`, "ads not cut" | **DAI is suspected and nothing was cut**: the delivered length differs from the feed's, and no publisher transcript located the ads (none in the feed, its self-check failed, or it found none) | Only a suspicion: DAI ad loads vary per download, so the copy we got may have none. **Check it by §3a before anything else.** Cut only with a command `ad-check.ts --propose` printed: the one that cleared the bar, or the combination the user picked (§3a) |
| `ingest` | `failed` | Already in the library, outside the 200-episode window, or the download failed | Report the tail it gives. A download that timed out or did not resolve is the network or the user's proxy: name the host and the error line from that tail and stop, without testing the connection yourself (`curl`, `dig`, `ping`). When the user says it works again, run `add-episode.ts` with the same link. **Never re-run ingest to fix something** |
| `retext` | `failed` | The episode is already committed, so `--unchecked-ok` is not allowed | Use the `fix-captions` skill instead |
| `test` | `failed` | See below | Fix the cause, then resume. Never relax a threshold |
| `commit` | `failed` | Usually commit signing, when you have it on | Stop and report. Never bypass it |
| any other | `failed` | | Find the root cause (§5). Resume once when the cause is one a resume or retry clears. If it fails again, park it (§4) with the root cause and options, and stop. Do not loop |

`pnpm test` goes red in four ways:

| Failure | Meaning |
|---|---|
| gap > 1.5s between lines | Gap-skip would seek across audible content. Give the two lines a shared instant |
| translation coverage / orphaned keys | Sentences changed after translating; resume, and translate fills only the difference |
| a word timed past its line's end | retime did not run or was refused; those words can never light |
| `sourceDurationSeconds − Σ adCuts ≠ durationSeconds` | The only record of what was removed from the delivered audio is broken. Investigate, do not paper over it |

### 3a. "ads not cut": check our own copy

The duration only raised the suspicion. What decides is our own captions: the whisper transcript of the very audio we downloaded. Apple's transcript is a reference only; its copy carries its own ad load, maybe the same ad in the same place.

1. `node scripts/apple-transcript.ts <slug>`. If it fails, go on without it and say so in the verdict.
2. `node scripts/ad-check.ts <slug>`. It lists every ad phrase and web address in our captions (line, time, text), the silence before the first line and after the last, and where Apple's ads sit against our lines. A non-zero exit is a failed check: §5, then park it (§4). **Never treat a check that did not run as "no ads".**
3. Read each hit with the lines around it, and decide what it is: a paid ad (a brand with a web address, a promo code, "brought to you by", "support for this show"; a host reading it counts too), the show promoting itself (its own products, follow and subscribe), or normal speech. Self-promotion is never an ad.
4. Then:
   - **No paid ad, and neither edge is silent for more than 30s**: `node scripts/ad-check.ts <slug> --verdict none --not-ad <line> … --apple-ok <n> …` naming every hit you judged not an ad, and every Apple ad the check prints as not adjacent or not located, after reading our lines around it, then resume. The report's Ads line gives the basis.
   - **An edge silent for more than 30s**: you cannot tell what is in it. Park it (§4), with this as the root cause.
   - **Paid ads**: `node scripts/ad-check.ts <slug> --propose <first-last>[,<first-last>] [--mixed <line> …]`, naming each ad's lines; name with `--mixed` every first or last line that also holds episode words. It places each cut on a pause in the audio and prints whether the cut clears the bar (both edges on a pause, no removed line holding episode words), the `retrim.ts --cut` arguments, and the text each cut removes.
     - **Clears**: run the printed `node scripts/retrim.ts <slug> --cut …`, then `node scripts/ad-check.ts <slug> --verdict cut`, which refuses if the lines retrim removed differ from the proposal; then resume.
     - **Does not clear, with two or more cuts offered**: park it (§4), then ask (§4) with one option per printed cut, saying what it removes and what it leaves, plus "leave it in"; recommend the one marked recommended. Their pick: `hold-night.ts <slug> --unpark`, that cut's `retrim.ts` command exactly as printed, `ad-check.ts <slug> --verdict cut`, resume. "Leave it in": `--unpark`, `ad-check.ts <slug> --verdict left`, resume. No answer: it stays parked with its reminder.
     - **No safe cut offered**: `node scripts/ad-check.ts <slug> --verdict left`, then resume. The episode goes live with the ad left in; the report and the last notification say where it is. The notification takes the ad's place and state from the report's Ads line, written after every step ran: an ad a later step cut is reported cut there. Better left in than cut into the episode.

## 4. Asking the user

- **Ask only the pick (evening routine), the push only when a problem the evening prompt lists (section 3 step 2 of `.claude/routine/local-task-prompt.md`) is still in the captions after the commit, and how to cut an ad when §3a offers two or more cuts.** A question has to come with material they can check without telling words apart by ear — they are learning English with this app. Everything else the script hands back, decide yourself and write in the report what you saw and what you did.
- **A caption error with evidence is fixed before the script's commit, not only reported.** While the run waits (`waitingOn` not empty), words Apple's transcript and whisper's second pass (`index.whisper-words.json`) both heard differently from the caption are fixed by the steps for `captions and Apple disagree over a stretch` below, so the fix goes into the script's own commit. Only what is still wrong after the commit is a question before going live.
- `the CDN still serves the old file` in `waitingOn`: relay it — an action only they can take, not a question. The fix is a purge in the zone's Caching → Purge by URL. **Never touch R2** — the origin is already right.
- `captions and Apple disagree over a stretch` / `captions and whisper's second pass disagree over a stretch` in `waitingOn`: a stretch of lines where whisper wrote something else, usually one line repeated over and over. The commit step checks this against both on every run, after every other step. Read what `words.ts`' own pass heard in that span (`index.whisper-words.json`). If it agrees with Apple, use it as the text: `retext.ts --batch` with each entry's `line`, then `resplit.ts` where a sentence was cut, then `words.ts --fill`, `retime.ts` and `translate.ts`, then resume; the resume checks the stretch again and blocks if it still disagrees. If neither whisper pass has it, say so in the status and do not resume. Resuming with the text unchanged accepts the stretch as it is.
- `captions miss a stretch` / `captions have an extra stretch` in `waitingOn`: both Apple and `words.ts`' own pass heard words the captions lack, or neither heard words the captions have (usually whisper writing the lines before it a second time; the judgment names the identical lines). Fix it as above, with `index.whisper-words.json` as the text. Lines that must go away instead carry the pieces of the true sentence, and `resplit.ts` joins them back into one. `retext.ts` refuses to rewrite one of two identical lines while `index.words.json` has a `repeats` entry for that text; delete that entry first (partial is legal) and `words.ts --fill` times it again.
- `captions miss speech before line N` in `commitBlockers`: retime started line N more than 3s later, and whisper heard words inside the stretch it left. `read.md` gives each such stretch: what whisper heard, Apple's words over it, and the caption lines over it with their translations; start from there, never by scanning `index.csv`, the Apple transcript or the whisper files. Put them in the captions: `retext.ts` with line N's text preceded by the heard words (check them with `hear.ts` over a wider stretch when they break off), then `words.ts --fill`, `retime.ts` and `translate.ts`, then resume. The commit step reads the captions again every time, so a resume alone never settles it.
- **A fix you cannot run here stops the run.** When a command a caption fix needs is refused or fails, never resume: a resume accepts everything waiting and commits the episode with the line missing, even when you are asked to commit it as it is. Park it (§4) and tell the user the exact command to allow.
- `caption tail unheard` in `waitingOn`: closing lines neither recognizer heard that the run did not delete on its own: more than 5 lines, a filler-only line, or text that also appears earlier. Check them against the end of `index.whisper-words.json` and Apple, delete the ones neither heard from `index.csv` along with their keys in `index.words.json`, then resume.
- **`push-night.ts --dry-run` or `publish-night.ts` exits 3**: this checkout has no GitHub repository the user can push to. Nothing is wrong; the episode stays on `main`, and nothing is held, asked or reminded.
- **Anything to ask before going live**: run `node scripts/routine/hold-night.ts <slug>` (`publish-night.ts` runs it itself when the push is refused or fails). It moves the episode's commit to `hold/<slug>` and puts `main` back where it was, so no later push can carry it to GitHub and onto the site; it works offline from the last fetched `origin/main`. Write the branch name in the report. To fix it later: `git switch hold/<slug>`, fix and commit there, `git switch main`, then `hold-night.ts <slug> --release` and `publish-night.ts <slug>`. Release fast-forwards when `main` has not moved; otherwise it rebuilds the episode as one commit and appends its list entry with the next id.
- **Stopped before the commit, with no resume tonight** (a `stoppedAt` you cannot settle, or a resume that failed again): run `node scripts/routine/hold-night.ts <slug> --park` without asking.
  - What it does: commits only this episode's files, its list row and a new show's channel art to `parked/<slug>`, never pushed, then cleans them off `main`.
  - Ignored files such as `index.mp3` stay where they are. They may be the only copy, so never delete them.
  - Write the branch name in the report, and leave a Todoist reminder when Todoist is connected, saying where it stopped, the root cause, what you already tried, the options with your recommendation (§5), the branch and the report path. Section 4 of `.claude/routine/local-task-prompt.md` says how. A parked episode nobody is reminded of stays parked.
  - To pick it up: on `main`, with those paths clean, run `hold-night.ts <slug> --unpark`. It re-appends the row with the next id and deletes the branch. Then resume.
  - **Never resume on `parked/<slug>`.** The episode reads as committed there, and the step that applies the caption corrections refuses it.
- `commitBlockers` naming another episode left in `index.json`: an earlier run was never committed, and its row would ship without its files. Stop and report; do not delete it yourself.

## 5. When something stops: root cause first

Get involved before you stop: find why it stopped, fix it when the fix is yours to make, and otherwise hand over the cause with options.

- **What you may read for it**: the log of every step the summary names (`stoppedAt`, `waitingOn`, a step's `notes`), with `grep -E` or `tail -n 30`; this episode's `index.csv`, translation file and `routine/runs/<slug>/state.json` (a step marked `done` there may have failed underneath); `index.apple.ttml` and `index.whisper-words.json` by `grep -o -E`; `hear.ts` and `apple-transcript.ts`. Never a script's source.
- **What you may fix yourself**: resume once; retry a network step once; the caption commands of §4; the ad check of §3a. Write in the report what went wrong, the root cause and what you did.
- **What is never done in the evening routine**: git, a change to code or config, commit signing, a push, deleting an episode. Each becomes an option in the reminder.
- **The reminder**: the step; the root cause, or what you checked and why it is still unknown; what you tried; the options, as many as there really are (one is fine), each saying what the user does and what happens, never needing an ear to tell words apart; your recommendation marked. The notification carries the root cause in one line.

## Never

- Never re-run `ingest.ts` to fix or backfill. `retrim.ts`, `align.ts`, `translate.ts`, `push-audio.ts` work on the local files.
- Never run `align.ts --snap` on an episode that has `index.words.json`.
- Never commit an episode outside the script, and never push except through `scripts/routine/publish-night.ts`, whose `push-night.ts` checks that this episode's commit is among those going out and refuses a held one. Vercel deploys every push to `main`, so the episode goes live together with every commit pushed with it; `publish-night.ts` then waits for it with `wait-live.ts`. When the deployment fails the episode is already on `origin/main`; never hold it then.
- Never leave a held-back episode's commit on `main`; any later push would put it on the site.
- Never leave a stopped episode's files uncommitted on `main`; park them.
- Never tell the user the captions are correct. Say what was checked.
