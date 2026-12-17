---
paths:
  - "src/lib/{episode-completions*,completion-payload}.ts"
  - "src/components/{CountdownMenu,UndoRing,FinishedDate,ContinueCard}/**"
  - "src/app/(site)/episodes/_components/FinishedRows/**"
  - "src/app/api/completions/**"
  - "src/app/podcasts/*/_components/Player/**"
---

**Saying an episode is finished (`lib/episode-completions.ts`, `/api/completions`, `/episodes?show=finished`)**

- **Only a declared completion makes an episode finished**; reaching the end does not. The home shelves, the pill and the `/episodes` filter read `episode_completions` alone.
- **The player asks rather than deciding**: the mark's popover opens by itself when playback passes the last caption line, or on arrival already past it — once per page, never signed out, never while the sentence drawer is open or lines are being selected for a note, without moving focus.
- **Never backfill completions from `updated_at`.**
- **The client never sends a time**; `finished_at` is the server's column default, and `parseCompletionPayload` has no field for one.
- **Days are local.** Bucketing happens in the browser.
- **Every failure is reported, never swallowed.** Nothing enters the cache before the server confirms it; no caller may discard the `Reach`.
- **The mark lives in the episode transport, rendered only once `/api/session` has answered or a signed-in `me` was restored, and not signed out (`useMayBeSignedIn`); its slot is absolutely placed, so nothing moves. The undo is `CountdownMenu`, a `Menu` with one item, *Mark as unfinished*, behind a marked episode's transport button and behind each Finished row's `···`** — never a bare unmark button. **The transport's menu shows a non-interactive `Menu.GroupLabel`, *Finished <date>* (`header`), above the item while no countdown runs; the Finished row's menu has none.** **Each Continue card's `···` opens the same menu with *Mark as unplayed*, which writes position 0** (`markUnplayed`), never deletes the row.
- **The transport's trigger is `MoreDots` in both states and opens a `Menu`**: unfinished, one item, *Mark as finished*, whose choice opens the confirm popover once the menu's close completes; finished, `CountdownMenu`. **The episode-end offer opens the popover directly**, and waits while the menu is open.
- **The mark is confirmed by a non-modal popover with the `ConfirmPopup` shell**, anchored to that 44px trigger (`Positioner anchor`), never a selection (`mentor-dialog.md`).
- **The confirmation asks *Have you finished?*, says the episode leaves the home page, then the date it takes, written out** (`formatListenedDay`, read when it opens). Audio and captions carry on; Escape or an outside press cancels.
- **The undo counts down instead of asking**: the item keeps the menu open (`closeOnClick={false}`) and becomes `UndoRing` + *Done* for `UNDO_REMOVAL_MS`; pressing it again cancels. **The timer lives in `CountdownMenu`, not the popup**; closing the menu does not cancel it. Leaving the page cancels *Mark as unfinished*. For *Mark as unplayed* (`confirmOnLeave`), unmounting, `pagehide` or the page going hidden during the countdown confirms at once, and pressing the card or its pill confirms before the navigation starts (`confirmNow`, in `onClickCapture`); only *Done* cancels. Run out with the menu open, the menu closes first and the unmark runs in `onOpenChangeComplete`.
- **The trigger's marked state is in its `aria-label`** (lint).
- **The trigger has no disc, marked or not, and none while its popover is open.**
- **A second press during the write is refused in `onOpenChange`, never with `disabled`** (focus would drop to `<body>`); the mark's popover also refuses to open while an unmark is in flight. **Mark and unmark share one mutation `scope`.**
- **The transport swaps the popover for the menu only once the popover's close has finished** (`onOpenChangeComplete`), and a mark confirmed from a popover the reader opened hands focus to the menu's trigger. A re-open while a due unmark waits for the menu's close is refused.
- **The mark shows as marked the moment it is confirmed in the popover**, unless the last pull said signed out: `useMarkFinished` writes the row into the `completions` query flagged `unconfirmed`, takes the server's list when it answers, and removes the row and raises the toast on failure. "Marked as finished." is raised on press and closed if the write fails. The undo (`useUnmarkFinished`) hides the row the same way and brings it back with the error: an alert above the Finished list, held by `EpisodeBrowser` so it survives the list emptying, a toast in the transport. **A write never counts as a pull.**
- **`FinishedDate` in a list row is `fg-muted` text on its own line under the episode's name, no icon; the transport menu's header is a solid `CircleCheck`, its *Mark as finished* is `CircleCheckBig` and its undo `RotateCcw`.**
