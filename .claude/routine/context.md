# Context for the nightly pick

This is an example. Replace everything in angle brackets; the nightly session reads this file before it
picks, so what you write here decides which episodes you are offered.

## Who this is for
<One or two sentences: what you do, and why you listen.> They are working toward:
- <a goal, such as following fast conversation in another language>
- <a goal, such as a skill you need at work>
- <a goal, such as a subject you are curious about>

Voxbatim is the tool they study with: one episode a day, read and shadowed sentence by sentence,
picking the sentences themselves.

## How to pick tonight's three candidates
`node scripts/routine/candidates.ts` has already dropped what is in the library, the show of the
most recent episode, anything in `.claude/routine/declined.json`, anything offered on three nights and never
picked, anything older than 60 days and anything outside 20–120 minutes. `--full` records the three it is given
in tonight's `offered.json`, which is how the offers are counted. It prints each
episode with `★` for a core show, its `?i=` link, date, length and description. Choose from that
output, and never invent an episode or a link:

1. Topic close to their goals: <the topics you want to hear about>.
2. Clear, natural conversational speech at a moderate pace, which is good for shadowing.
   Avoid crosstalk, music-heavy shows and scripted narration. <Anything else you find hard to follow.>
3. Between two that fit equally well, take the shorter: adding an episode costs time and tokens
   roughly in proportion to its length, while they read and shadow only some of its sentences.
4. Spread the three across different shows where you can, with different lengths and topics.

**Core and selective shows.** The pool is `.claude/routine/shows.json`. The shows marked
`"core": true` are what they listen to by default; the rest only when a particular episode's topic is
a clear fit. **At least two of the three candidates come from core shows.** The third may come from a
selective show when its topic earns it; when the core shows do not have two that fit, fill from the
selective ones and say so.

The pool is their choice. Do not look for shows outside it, or add one to `shows.json`, unless
they ask.
