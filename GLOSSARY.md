# Glossary

Words that mean something particular here. The rules are in [CLAUDE.md](./CLAUDE.md).

## Words on the page

One thing has one word across the site. Use these in new copy, and wherever a prompt names something on the page.

| Word | In code | What it is |
|---|---|---|
| line | sentence | One caption line: what you tap, hear, copy or save from. |
| expression | unit (`units`) | A word, phrase or whole line saved from the captions. **It cannot be made again**, unlike audio, captions and translations. It is placed by the text of its line, so changing caption text can orphan it, with no error. |
| collection, Saved | | Everything you saved. The action is **save**; the tab on Records is **Saved**. |
| note | `knowledge_notes` | Up to eight lines in a row kept with your own words. It is about what was said, so it is never reviewed. Placed by text, like an expression. |
| question | `review_attempts`; kinds `translate`, `cloze` | One thing to answer in a review. You hear the line with one saved expression hidden. Meaning (`translate`): say what it means; the mentor grades it. Fill-in-the-blank (`cloze`): type the hidden words; code grades it. A line the mentor wrote has no audio and shows the expression marked. Never "card" on the page. |
| done, finished | | A day's review is **done**; an episode is **finished**. |
| summary | `mentor_notes` | What the mentor writes about a day, every night, or a week, on Mondays. |
| practice | `mentor_lessons` | The week's exercises on expressions you have not learned yet. It never changes the review schedule. |

## The mentor and review

**mentor** — the AI in the app. It can read and talk, never change what you saved or when you review it. The site calls the Claude API; the nightly job runs `claude -p` on a subscription.

**nightly job** (`mentor-daily.yml`) — the GitHub Actions workflow Vercel's cron starts each night through `/api/cron/mentor-daily`. It runs `scripts/mentor/daily.mjs`: each account's daily record and weekly summary, the next day's review plan, the pushes.

**daily record, weekly summary** (`mentor_notes` kinds `day_summary`, and `mentor_overview` with a `week`) — the mentor's summary of one learning day, written by the nightly job after it, and of one Monday-to-Sunday week, written on the Monday after. Records shows both under Summary.

**learning day** — a day that starts at midnight at `shared/settings.json`'s `utcOffset` (`dayKey`, `shared/day.ts`). `review_attempts.session_id` holds it.

**explanation** (Explain, `sentence_analyses`) — what the mentor says about one line. Paid for once, then read from the database.

**follow-up** (`mentor_messages`) — a question under one line's explanation. The chat in the mentor panel is separate: it is about the page beside it.

**entry** (`Expression` in code) — a word or phrase an explanation lists. Once saved, it is an expression.

**lemma_key** — gives "took off" and "takes off" one key. Code computes it, never the AI, so the same word always gets the same key.

**sense** (`sense_no`) — one meaning of an expression. Review goes by sense: "pick up" a friend and "pick up" a language are two schedules.

**review schedule** (`review_cards`) — when a sense is due next.

**tier** — how well a sense is known, by its review interval: shaky (under a day), sticking (up to 21 days), learned (longer). Only review moves it.

**shadowing** (`shadow_attempts`) — reading a line aloud after the original. Azure tells which words came out clearly.

**goal** (Your goal) — what you are learning English for, in your words. It sets the scene of example sentences: in follow-up answers, and which lines the week's practice uses. It never judges a day.

**learner profile** (`learner_profile`) — what the mentor has worked out about you: where each sense goes wrong, which sounds are unclear. Every entry points at its evidence.

**settings** (`shared/settings.json`) — your language, and the UTC offset your day starts by. Names ending in `_zh` or `Zh` hold your language, whatever it is.

## Episodes and audio

**slug** — an episode's folder name and part of its URL. Written once; it is the episode's identity.

**channelSlug** — the same for a show. Never derived again from the publisher's name, or a renamed show would split in two.

**guid** — the publisher's identifier for an episode in the feed. `ingest.mjs` finds the episode by it.

**trackId, showId** — Apple Podcasts' numbers for an episode and a show, read from a link.

**DAI** (Dynamic Ad Insertion) — the host adds ads at the moment of download, so two downloads of one episode differ. That is why the audio is self-hosted: **the file transcribed must be the file played**.

**host-read sponsor read** — an ad the host reads out. It is in every copy, so the DAI checks cannot see it; `sponsors.mjs` finds it in the text.

**delivered, served** — two timelines: the audio as downloaded, and as hosted after trimming. `index.source.vtt` is on the first, `index.csv` and `index.mp3` on the second.

**adCuts** — the ranges cut from the delivered audio, in `index.json`. It converts between the two timelines, and it is the only record of what was cut.

**dead air** — silence before the first word or after the last. Only the two ends are trimmed.

**transport** — the episode page's playback controls (`Player`): previous, play, next and the controls beside them.

**evening routine** — the scheduled run of `scripts/routine/new-episode.sh`: a tmux session in which Claude Code picks one episode and adds it through `add-episode.mjs`.

## Caption timing

**VTT, cue** — a caption file, and one entry in it: a time range and its text. A cue is not a sentence; `vtt-to-sentences.mjs` puts sentences back together.

**DTW, `t_dtw`** — how whisper times each word, and the time it gives. `t_dtw` is the **end** of a word, so a word starts at the `t_dtw` before it. Without the `-nfa` flag it fails silently: every time comes out negative.

**snap, retime** — two ways to fix when a line appears. `align.mjs --snap` moves the switch onto a silence. `retime.mjs` moves it onto the measured word times, and is the one to use.

**gap-skip** — while playing, a playhead that falls between two caption lines jumps to the next line's start (`lineIndexAt`, through `jumpToTime`).
