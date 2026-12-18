---
paths:
  - "src/app/podcasts/**"
  - "src/stores/podcast.ts"
  - "src/providers/podcast-store-provider.tsx"
  - "src/lib/{line-index,frame-line,caption-words,episode-intent,episode-progress*,progress-payload,media-seek}.ts"
  - "src/components/ListenPill/**"
  - "src/app/api/progress/**"
---

## Runtime architecture

```
page.tsx (Server Component, prerendered)
  ├─ readFile index.json  → podcastIntro
  ├─ readFile index.csv   → Papa.parse → transcriptSegments
  └─ PodcastStoreProvider key={slug} ← here, never in the app layout
       └─ PodcastPlayer          ← Toast.Provider here (also Records' SavedList, /notes/<slug>'s EpisodeNotes), never in the app layout
       ├─ Player                 ← owns <audio>, sole owner of currentTime; mounts SentenceDrawer
       │    └─ SentenceDrawer    ← one line: play, Save as note, the entry that opens MentorDialog (or signs in)
       ├─ PodcastRollingCaptions ← @tanstack/react-virtual virtual list
       ├─ NoteBar / NoteCard     ← write a note on selected lines / read one, edit its words
       └─ Toaster                ← renders what Toast.useToastManager queued
```

- Only `Player`, `PodcastRollingCaptions`, `NoteBar`, `NoteCard` and `useNoteFlow`, all inside `PodcastPlayer`, consume the zustand store (`stores/podcast.ts`, one per page; lint). `Player` and the captions talk only via it, except notes and note actions (`useEpisodeNotes`, `useNoteFlow`), built once in `PodcastPlayer` and passed to both. Player's `timeupdate` writes `progress`; `lineIndex` comes from the word sweep's frame loop reading `audio.currentTime` (`followFrames`, never skips a gap) and from `progress` (which alone skips gaps and re-centres).
- **`PodcastStoreProvider` is mounted in the episode page, keyed by `slug` (episode → episode links too), never in the root layout (lint).** Its setter is never called; a new store resets the episode.
- **A cold open starts the store at line 0, as server-rendered; a client navigation, at the cached resume line** (`cachedArrival`: none until progress and completions settle) **or at a `?sentence=` intent's sentence** (line 0 when a link's sentence is gone); on a cold open with one, `Player`'s effect moves the captions there on mount. **The intent comes from the followed link (`arrivalSearch`, recorded by `EpisodeLink`)**; `window.location` is read only as its fallback when no link was recorded for this path.
- **Nothing under the episode page reads `useSearchParams` or nuqs** (lint covers `app/podcasts` and `MentorDialog` only). `?sentence=`, `?from=`, `?n=`, `?play=1` and `?resume=1` are read once, in the effect that acts on them, via `arrivalSearch` (`episodeIntent`), and kept in a ref. **The virtualiser gets an `initialRect`**; the server renders the first rows.
- Seeks go back via `onJumpToTime` / `onPlayFromTime` callbacks on a ref: `jumpToTime` seeks only, `playFromTime` seeks and plays. **The gap-skip uses `jumpToTime`** and does nothing while paused.
- A caption row is inert except the sentence glyphs, **one tail control** (the sentence-drawer button), and a noted line's tint, which opens the note card. While selecting lines the whole row is one target (`notes.md`). **The seek handler sits on an inline `<span>` around the text, never the block**; the tail control is outside it.
- **A sentence click seeks `DOUBLE_CLICK_GRACE_MS` (250ms) later; a second click cancels it** (not while selecting lines, where a tap acts on release). **Every give-up path in the handler cancels the pending timer first.**
- Captions: **24px on a 42px line** from `md` up, **18px on 28px** below (`text-caption`, resized by the phone block in `globals.css`); translations 18px / 16px (`text-lead`). **The pre-measure waits only for Afacad Flux** (`CAPTION_FONT`), never `document.fonts.ready`. A one-line row is 54px from `md` up, 52px below, set by the 44px tail control. **All row heights are read before any row renders and fed to `estimateSize`** (`measureRowHeights`, `row-heights.ts`: an invisible copy of the list, re-run when the column width settles and when selecting lines starts or stops, which adds a 44px column each side; `ROW_ESTIMATE` until then). **Its markup copies the row's: change both.**

**Word-level highlighting (`lib/caption-words.ts` + `index.words.json`)**

- **Only the current line is split into word spans: unspoken `text-fg-muted` (the non-current gray), spoken `text-fg`. Never add an in-between shade.** A line may turn current ~0.5s before its first word with nothing bright (accepted); a fix must not be a text color.
- **Line 0's offsets are read at build time and passed down**; `index.words.json` is preloaded only when it exists. Another current line waiting on the file is dimmed whole (`wordsPending`), never lit whole.
- **When `timedCaption` returns null the row renders whole.** No runtime string matching.
- **Any word click seeks to the sentence start.**
- **The sweep reads `audio.currentTime` via `PlayerRef.currentTime` in a `requestAnimationFrame` loop, never `progress`**, re-rendering on word boundaries (gated by `spokenWordCount`) and once per line change. **`readCurrentTime` keeps a stable identity** (`useCallback` in `PodcastPlayer`).
- **State holds the raw audio clock, never elapsed; the row computes its own.**
- Seeking to a line has **no keyboard or screen-reader path** (accepted; lint).
- **Translations show only in the sentence drawer, one line at a time**: not in the caption list, no transport control.
- **A browser test that records shadowing intercepts `/api/shadow/score` (its stub answers `lit` and `hints`), `/api/shadow/word-score`, `GET /api/shadow/original` and `/api/shadow/word`**: recording starts the original's scoring at once, which calls Azure and writes `shadow_originals`, and a score prefetches each dim word's audio from Azure.
- **"Back to current" shows only when the captions are detached *and* the current line is not fully visible**, its arrow pointing at the line. The transport's Play does it first (`requestFollow` in the store); pause does not.
- **Following re-attaches once scrolling settles (`REATTACH_IDLE_MS`) with the current line fully in view; never instantly.** Every detaching gesture arms that check too. A live selection or selecting lines blocks it; when noting ends (saved, ✕ or left) the captions stay put and re-attach only by that check or Back to current.
- **Read the current line's position from the DOM**; unrendered, compare against indices in the DOM, never `virtualizer.getVirtualItems()`.
- **Effect cleanups reset handles (`measureFrame.current`, `idleTimer.current`) to `0`, not only cancel them.**
- **Measure after every render, not only on scroll**, coalesced to one per frame.
- **Never compare scroll positions to tell whether the user scrolled**; locating a row by rect is fine.

**Where the playhead was (`lib/episode-progress.ts`, `/api/progress`)**

- **A position is a convenience, not a possession**: no tombstone, no merge, last write wins.
- **Nothing on the reading path depends on it**; `episode-progress-sync.ts` swallows every failure, no toast.
- **A put-back (*Mark as unplayed*) is kept in `localStorage` (`voxbatim:put-backs`, slug and time) and read as position 0 on cache restore (the persister's `deserialize`, `restorePutBacks`) and when a pull answers (`withPutBacks`).** It is dropped once the server returns under `MIN_RESUME_SECONDS` or no row, after `PUT_BACK_HOLD_MS`, when this device writes that episode again (`settlePutBacks`, `saveProgress`), and with the account cache (`forgetPutBacks` in `forgetAccountCache` and Sign out). Another device's write inside the hold stays hidden here until then.
- **`?sentence=` outranks a stored position**; both seek, neither plays. **`?n=` picks the occurrence of a repeated line (from 0; bad or missing → 0; past the last → the first).** A sentence link moves the captions at once and seeks via `seekTo`. Once placed (held or applied), `sentence`, `from`, `n` and `resume` leave the address (`history.replaceState`). Every sentence link comes from `sentenceHref`, every note link from `noteHref` / `noteLink`, or `shortNoteLink`, whose `/p/<id>` `next.config.ts` redirects here with `?from=` and `?n=` kept (`?from=`, `notes.md`); a sign-in from the sentence drawer or the mentor returns to the drawer's line and occurrence (`SignInReturnContext`).
- **A visit arriving by a sentence or note link (`arrivesByLink`) writes no position to the server or the cache, whatever is played** (`shouldWrite`'s `arrivedByLink`); it keeps its position in its own history entry (`LINK_VISIT_ENTRY`, about once a second), and a reload of that entry resumes there and is still a link visit; a sign-in return carries `resume=1` (`sentenceHref`'s `resume`) and is a plain visit. A sentence gone from the captions drops its Recently Searched entry and stays at 0 with a toast (one `id`); with `resume=1` it falls back to the resume.
- **Only `?play=1` starts playback, and only the listen pill sets it** (lint); a refused `play()` (iOS) is caught and ignored.
- **The listen pill has three states, by glyph**: play + full length (unplayed), play + bar + time left (in progress), restart + full length (finished). **A declared completion reads as `finished`; no fourth state; `unknown` renders as `unplayed`. The pill draws from cached rows once restored** (`settled`, not `reach`).
- **A resume never yanks a reader who already started; the only test is whether the playhead moved** (`shouldApplyResume`, `RESUME_TAKEOVER_SECONDS`). **Never add a `!paused` test**: `play()` flips `paused` synchronously. **Arm the seek before `play()`.**
- **The resume starts from rows restored from localStorage** (`settled`), awaiting the restore or, if nothing is cached, the pulls. The pulls always run; on landing, `resumeCorrection` moves the playhead to the server's position only if the seek has not landed or the playhead has not moved since. **A correction needs only this visit's progress pull answered**; completions use the cache if their pull fails. **The captions move as soon as the position is known; only `audio.currentTime` waits.**
- **Every seek in `Player` goes through `seekTo`, the file's one `currentTime =`; every read of where the reader is (word sweep, resume, correction, `progress`) goes through `playhead()`**; only the end-of-episode check and the saved position read the element's clock. **The saved position reads the held target, else the element its effect captured, never `audioRef`**.
- Paused before this load has had data (`loadeddata` or `playing`; reset by `emptied` and Retry), `seekTo` only records the target (`pendingSeekRef`) and moves the captions, applying it on `play` or `loadeddata`. No position is written while no target is held, the load has had no data and the clock is 0. Retry keeps the position. **A decode error (`MediaError` 3) runs Retry itself, playing on if it was playing, at most once a minute (`reloadsOnError`)**; any other error, or a second one that minute, pauses, shows the error and Retry, which reloads and plays on only if it was playing when the error came. **Retry on `Playback failed` only calls `play()`.** **The play button picks play or pause from `audio.paused`** (`load()` pauses without a `pause` event).
- **The play button spins only while playing without enough data (`transportSpins`: not paused and `readyState < 3`, or `waiting` until `playing`); paused it is always ▶.**
- **No position is written before this visit's progress pull answers; the resume's own seek counts as the last write** (`lastWriteRef`).
- **The resume effect holds "once" through fixed deps and a cleanup that removes its listener, never a ref latch** (dev's double-invoke); `changeProgress` goes through `useEffectEvent`.
- **Writes are throttled to one per 15s** (`shouldWrite`); pause, tab hide and unmount force a write past the interval, never past the "did it move" check.
- **`saveProgress` uses `keepalive`.**
- **The resume needs progress and completions**, cached or pulled; the episode page preloads both GETs in `<head>`.
- **With the duration unknown the progress bar renders nothing.**
- **The progress slider's handle is the conch (`voxbatim-mark.svg`), 24px, 28px while pressed**, inside the 44px hit area.
- **The progress slider seeks on release (`onValueCommitted`, lint), writing `progress` there**, and clears its scrub position on window `pointerup` / `pointercancel`.
