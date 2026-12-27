---
paths:
  - "src/app/(site)/records/**/SavedList/**"
  - "src/components/{ExpressionDialog,ExpressionPages,ExpressionExplanation,ConfirmPopup}/**"
  - "src/hooks/{use-sentence-playback,use-save-expression}.ts"
  - "src/lib/{units-*,saved-groups,saved-before,related-expressions,links-sync,sense-retry,sentence-audio,episode-assets,marked-caption}.ts"
  - "src/app/api/{units,links}/**"
  - "src/lib/warm-copy.ts"
  - "shared/{selection,sentence-analysis,lemma-key}.ts"
---

**Saved expressions (`lib/units-store.ts`, `lib/units-sync.ts`)**

- Anchoring is by **sentence text**, never a timestamp. `buildUnit` and the "already saved?" lookup share one `draftKey`.
- **Nothing in the units path throws**; a malformed response drops out through `isUnit`.
- **A storage failure is reported, never absorbed or written around.** A save or removal shows in `units` at once, rolled back if the server refuses; a known signed-out reader is refused first. **Every caller renders the outcome** (lint). **A save raises no toast: the control turning saved is its report** (`saveRevision`, a follow-up card's Update on an unsaved card the analysis or an earlier answer gave: the card folds or its bookmark fills, plus an announcement); a failure raises the error toast.
- **An in-flight save's row has an id the table has never seen; the control ignores presses until it lands** (`isSavePending`).
- **The server is a unit's only home** (lint, tests). Future local storage holds only what nobody would miss.
- **Only the mentor's expressions are saved, as `"selection"` units; no whole-sentence save** (older `"sentence"` units stay readable and removable). All saves go through `useSaveExpression`, **whose save, remove and update mutations share one `scope`**.

**Saved expressions (Records' Saved tab)**

- `SavedList`: a client list over `units` saved on the day or week Records has open (`savedOn`, reader's clock); episode names from `EpisodesProvider`.
- **One card per sentence** (`groupBySentence`, `lib/saved-groups.ts`): the sentence (not pressable) and every expression saved from it in the period (another day's saves are on that day's card). Controls: conversation (`MessagesCircle`, opens the mentor dialog), the headphones link, remove (the sentence and the card's expressions). **A card does not play its sentence.**
- **Tapping an expression chip opens the expression dialog** (`ExpressionDialog`, Base UI `Dialog`, `modal` layer; from `md` up the mentor dialog's width `min(72rem, 100vw−3rem)`, 24px above the bottom, content height; full screen below), marking the chip's span in the sentence while open. Header: ‹ (after a neighbour move), mentor icon, the one `Dialog.Title` phrase (`Get into it!`, or by the relation reached through: `A close relative!`, `We go together!`, `Don’t mix us up!`, `Total opposites!`), ✕. Body: the mentor's full explanation (`ExpressionExplanation`, `GET /api/units/details`), then **Related expressions** with the neighbour count.
- **Related expressions: `GET /api/links`** (`links` query, never persisted), one block per relation, fixed order Similar meaning (`near`, `success`), Related idea (`related`, `fg`), Easy to mix up (`confusable`, `fresh`), Contrast (`contrast`, `caution`): a borderless `bg-scrim/30` fill, icon disc in its color, name, one-line hint, fold chevron 24px from the right. **No neighbour, no block; no block, no section.** Only expressions still collected, ≤ 4 per relation, own-side rank first (`relatedOf`, `lib/related-expressions.ts`); a row each: a `bg-raised` chip like the card's, then this side's note in the learner's language (if any), no rules between; no ›.
- **From `md` up two or more blocks sit in two masonry lanes, `gap-3` both ways; no block spans both; a lone block takes the full width**: in fixed order, each goes into the lane shorter so far (`intoLanes`), by heights measured in a layout effect before the first paint. Lanes are set once per set of neighbours: a fold never moves a block to the other lane; a changed set of neighbours re-places them. Below `md` one column, fixed order. **The heading row folds a block** (⌃ / ⌄, `aria-expanded`) to its heading and ` · N`, in place; folds survive a neighbour round-trip, reset on close (`onOpenChangeComplete`).
- Pressing a neighbour replaces the content; ‹ steps back a level; levels whose expression is gone drop out (`visibleStack`), none left closes it, as do ✕, Esc and an outside press. **The mentor and expression dialogs are never open together**; the mentor dialog opens an expression inside itself, through the same `ExpressionPages`.
- **A neighbour move slides 24px and fades (`AnimatePresence mode="popLayout"`, 300ms, `--ease-drawer`), ‹ reversed, and scrolls to the top; the leaving copy is `inert`.** From `md` up the scroller's height follows a `ResizeObserver` on the content: a CSS `height` transition only during the slide, its overflow hidden until the slide ends, set directly otherwise (a fold's 250ms animation drives it); never Motion `layout` (it squashes text). Below `md` no height. Reduced motion: opacity only.
- **Card order is frozen while the tab stays on a day or week** (`freezeOrder`): a mentor-dialog save moves no card up until the list is next shown.
- **The card's remove asks first in a `ConfirmPopup` on its trash button, never a modal** (worded by `describeLineRemoval`); nothing goes until confirm. The expression dialog has no remove; the mentor's bookmark removes without asking.
- **Four empty states (in flight, failed, signed out, empty) keyed on the pull's `Reach`, never `AuthState`**.
- **"Listen" carries the sentence, not a timestamp**: `/podcasts/<slug>?sentence=<text>` (`sentenceHref`), resolved client-side. **It seeks, never plays.**
- A card's translation is the **save-time snapshot**, not the current translation file.
- **A failed `links` read: one line at the top, `Couldn’t load related expressions.` with Try again**; the list works without it.
- **A signed-in visit silently retries the saved-meaning judgement once an expression has waited ten minutes for it** (`needsSenseRetry`, `retrySensesOnce` in `lib/sense-retry.ts`, `POST /api/units/senses`).
- **One column of cards, newest first, ungrouped**; none in the period: a centered empty state (`markedEmptyToday` / `markedEmptyDay` / `markedEmptyWeek`, `lib/warm-copy.ts`) and `Go to listen`. Virtualised (`SavedRows`, `@tanstack/react-virtual`) against `PageShell`'s `<main>` scroller; `scrollMargin` from the list's offset in it, heights from `measureElement`.
- **`/records?unit=<id>` (`unitHref`, from search and the mentor; `/collection` redirects there with its query) opens the unit's save day in Saved, centres its card, rings it once, opens its expression dialog, then clears the parameter with `replace`**; a whole-sentence unit is only ringed; one no longer saved leaves a line at the top. An open mentor dialog finishes closing first. **A unit already in this visit's `units` opens from it at once, waiting on neither the pull nor the calendar**; the pull still runs, and if it no longer returns the unit the dialog closes and the line shows.

**Playing one saved sentence in place (`hooks/use-sentence-playback.ts`, `lib/sentence-audio.ts`, `lib/episode-assets.ts`)**

- **In Saved the mentor dialog's play plays one sentence, stopping at its `endTime`.**
- **`CirclePlay` / `CirclePause`, a real pause.** Direction from `audio.paused`, never a ref. A finished sentence replays from the start; only a mid-sentence pause resumes. Paused renders like playing (the sweep parks).
- **This path never touches progress or the episode page's store** (lint): local state and refs only; `Player` is not reused.
- **Refuse play only when the captions arrived without the sentence.** A failed fetch is `unknown`, not `missing`, and stays pressable; a press awaits it and reports. **Never collapse the two.** In the mentor dialog a refused play does nothing; the note under the line says why. **Removal and playback errors render separately**, never merged with `??`.
- **The `<audio>` has no `src` until a press**: one element for the list, assigned imperatively, at a fixed position in a shape that never changes; empty states are computed, not early returns. **Ask `audio.src`, never a ref beside it.**
- **An outside play (lock screen, Control Center, AirPods) after a sentence ended replays it**, like the page's Play; with none finished it is paused at once.
- **Closing the drawer calls `release()`** (drop `src`, then `load()`); changing sentence only calls `stop()`.
- **The hard stop rides the word-sweep `requestAnimationFrame` loop, running while paused and exiting also on `audio.ended` and `audio.error`; verify it by measuring, never by ear.**
- **Every press takes a generation number that every await checks.** Pressing the spinner cancels the load. `playingRef` and `loadingRef` are written **synchronously beside their setState, never from an effect**.
- **Color is the episode page's ladder exactly** (`text-fg` / `text-fg-muted`, `duration-75`, resting `text-fg-soft`).
- No word times: the sentence plays lit whole. A repeated sentence plays its first occurrence with its times from `repeats`, **and says so under the line**.
- **`SavedCard` is memoised, gets no playback state and keeps stable callbacks**; it prefetches its episode's captions and word times on scrolling into view.
