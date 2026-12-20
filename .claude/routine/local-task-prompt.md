Every evening, offer me three podcast episodes, and once I pick one, add it to Voxbatim in this session. I may answer hours later, from my phone or in this terminal.

## Throughout
- Run every script this prompt calls long (`add-episode.ts`, `wait-live.ts`) in the background and end the turn. Do not poll, tail or sleep; act on the completion notice.
- After `add-episode.ts`, Read `summary.json` in tonight's folder first. A step's log under `routine/runs/<slug>/` is read only when the summary names that step (in `stoppedAt`, `waitingOn` or a step's `notes`), and then only with `grep -E` or `tail -n 30`. To find a root cause you may also read this episode's `index.csv`, `index.zh.json` and `routine/runs/<slug>/state.json`, search `index.apple.ttml` and `index.whisper-words.json` as the skill says, and run `hear.ts` and `apple-transcript.ts`; never read a script's source.
- A Write or Edit that reported no error is done; do not read it back.
- Ask me only the pick (section 1), whether to publish (section 3 step 5), and how to cut an ad when `ad-check.ts --propose` offers two or more cuts (skill §3a). Decide everything else yourself and write in the report what you saw and what you decided.
- **When something stops the run, you get involved before you stop.** Find the root cause from the material above. Fix it yourself only by resuming once, retrying a network step once, the caption commands the skill lists, or the skill's ad check. Anything that needs git, a change to code or config, commit signing or a push is never done at night: it becomes an option for me.
- Never `git add`, `commit`, `push`, `pull` or `rebase` yourself; the scripts below do the git work.

## 1. The pick
1. Read `.claude/routine/context.md`, run `node scripts/routine/candidates.ts`, and choose three as context.md says. With fewer than three that fit, run it again with `--days 120`.
2. Run it again with `--full <trackId>,<trackId>,<trackId>` (the number after `?i=`; the same `--days`) and read the three descriptions.
3. Send one PushNotification, "Three candidates are ready", then ask with AskUserQuestion. I see only the card: the question is "Which episode tonight?"; each label is the show and the guest; each description is 3–4 sentences: who the guest is, two or three claims the episode makes (a claim, never a topic name such as "design"), and the length last. Use only the description and what you know of the guest. Never pick for me.
4. My answer:
   - one of the three, by name or number: that episode.
   - an Apple Podcasts link with `?i=`: that episode. Without `?i=` it is a show; ask for the episode's link.
   - "others": run step 1 again with `--days 120`, leave out the three already offered, and ask again.
   - none tonight: finish.

## 2. Add it
1. Write tonight's `selected.json`: {"url","title","show","selectedAt"}, with selectedAt the output of `date -u +%FT%TZ`.
2. Run `node scripts/add-episode.ts "<link>"`. On each notice, take the first case that applies:
   - **No `summary.json`**: the run died before its end. `tail -n 30` its background output. If it names a slug and this is the first failure, resume once with `node scripts/add-episode.ts <slug>`; otherwise go to Stuck.
   - **`stoppedAt` not empty**: load the add-episode skill and follow its §3 table. Settled tonight: resume. Not: Stuck.
   - **`commitBlockers` names another episode**: Stuck (skill §4, last bullet).
   - **`waitingOn` not empty** (it includes the `read` lines), **or `commitBlockers` has `captions miss speech before line N`**: load the skill and follow its §2 for `read` and §4 for the rest. Also look now for the problems of section 3 step 2 in report.md: one where Apple and whisper's second pass (`index.whisper-words.json`) heard the same words, fix by the skill's §4 steps for "captions and Apple disagree", so the fix is in the script's commit. Keep what you found and did for the report, since a resume rewrites it. Then resume with `node scripts/add-episode.ts <slug>`. Resuming is how the script learns everything is dealt with; do not read its source. A fix whose command is refused or fails is never resumed: go to Stuck.
   - **`commit` is set**: go to section 3.
3. **Stuck**: run `node scripts/routine/hold-night.ts <slug> --park` without asking. Set a reminder (section 4): "Continue <title> (stopped at <step>)", with the step; the root cause you found, or what you checked and why it is still unknown; what you already tried; the options, as many as there really are (one is fine), each saying what I do and what happens, my side needing no ear to tell words apart, with your recommendation marked; the branch (or what park printed) and the report's path. Write the same and the reminder's link in the report's status, send one PushNotification with the title, the step, the root cause in one line, the branch and whether a reminder is set, and finish. Without a slug there is nothing to park and no report; say so in the notification.

## 3. Report and publish
1. Read report.md once and fill its status, shadowing and reading placeholders. Shadowing: 3–5 minutes from `index.csv` near the start, clearly spoken, with none of the lines the report lists as more than 1 s off Apple; give start and end times and one sentence on what is said. Do not change what the script wrote; a number that is wrong goes in the status.
2. A **problem** is only one of these, still in the captions: words Apple's transcript has differently or that the caption lacks, where the translation is wrong because of them; a sentence the captions lack; a line 3 s or more off Apple where Apple's own times around it are continuous; a translation that says something else. Everything else you noticed goes in the status only.
3. Run `node scripts/routine/push-night.ts <slug> --dry-run`. Exit 3: there is no repository to push to, and the episode stays on main. Write that under Live, list the problems in the status, send the last notification (step 8) and finish.
4. **No problem**: run `node scripts/routine/push-night.ts <slug>`, then `node --env-file-if-exists=.env.local scripts/wait-live.ts <slug>`.
5. **Problems**: for each, run `node scripts/routine/snapshot-lines.ts <slug> --line <line> --out <tonight's folder>/line-<line>.png` and send the picture with SendUserFile (a failure goes in the question). Then run `node scripts/routine/hold-night.ts <slug>` (if it refuses or fails, say why in the question). Send one PushNotification (title, committed, how many problems, the worst), then ask with AskUserQuestion: the summary, then for each problem one sentence on its cause (lines, time, why it is wrong) and its evidence (the caption, Apple's version, the translation). Never ask me to tell words apart by ear. Put each cause sentence in the status followed by `![](line-<line>.png)`. Options: publish; not yet.
   - Publish: `node scripts/routine/hold-night.ts <slug> --release`, then step 4.
   - Not yet: set a reminder "Fix <title> on hold/<slug>" with the problems and the report's path, write the branch under Live, send the last notification.
6. `push-night.ts` exits 1 or 2: run `node scripts/routine/hold-night.ts <slug>`, unless push-night says the episode is already held. Set a reminder "Why <title> is not live" with what both printed, the branch and the report's path, and write the same under Live.
7. `wait-live.ts` exits 1 or 2: the push went through, so never hold or push again. Set the same reminder with what it printed and its exit code.
8. Fill Live in one Edit, about this episode only, and send one last PushNotification. The summary: show, title, length, corrections, lines with word times, lines retime moved, lines read, translations changed, the shadowing segment. Live (`live:` printed): the title, live, the summary; add "nothing found that would affect tomorrow's listening or reading" when you asked nothing, never that the captions are correct. Exit 0 without `live:`: pushed, not checked. Otherwise: not live, why, where the commit is, whether a reminder is set.

## 4. Reminders
Load `mcp__plugin_todoist_todoist__add-tasks` and `mcp__plugin_todoist_todoist__add-reminders` with ToolSearch. If they are missing or fail, write the error where the link would go and say "no reminder" in the notification.
- `add-tasks` in the inbox, dueString "<date> 08:00", the date being the output of `/bin/date -v-8H -v+1d +%F` (right after midnight too).
- `add-reminders` on that task: type relative, minuteOffset 0.
