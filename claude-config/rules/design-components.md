---
paths:
  - "src/components/**"
  - "src/app/**/_components/**"
  - "src/app/**/*.tsx"
  - "src/**/*.css"
---

# Design: components

How each control looks and which one to pick. The Judgement every control answers to, and the tokens, type and spacing, are in [design.md](./design.md). **A mockup follows both files as much as shipped code does.**

**Buttons** (`src/components/ui/button.tsx`)

- **Every button is `Button` or `buttonVariants`; a call site passes only `variant`, `size` and layout classes** (margin, position, `shrink-0`, visibility). Look and size belong to the variant. A Base UI part that is a button renders as `<Button render={<Part />}>`; the toast's action is the reverse, `<Toast.Action render={<Button />}>`.
- **Pick a text button by its job.** All are `rounded-full`:

| Variant | Look | Use for |
|---|---|---|
| `primary` | White fill | The main action |
| `secondary` | `bg-fg/10`, `/15` on hover, no pressed look | A second action beside a `primary` |
| `text` | No fill, white, no hover change | Any other text action |
| `danger` | `bg-danger/10`, `/15` on hover, red text | Only the confirm that removes, beside a `text` Keep |
| `chip` | `bg-raised`, `/15` on hover, at least 32px, `meta`, wraps | Only the mentor panel's quick questions |

- **Pick a text button's size by where it sits, never by importance**: `sm` (32px) in a popover, confirm, toast, in-page hint or mentor expression card; `md` (medium, 40px, the size when none is given) in an ordinary modal, empty state or end screen; `lg` (48px) in the full-page mentor layer and for a page's one main action. Buttons side by side share a size. `inline` is a `text` button inside a sentence, at the sentence's size.
- **Pick an icon button by its look.** All are 44px; `sm` is 36px with no larger hit area:

| Variant | Look | Use for |
|---|---|---|
| `icon` | No fill | The default, delete included (red only on its confirm). `sm`: a button that plays one sentence; the shadowing hint's speaker, microphone and ear; a saved card's and a note card's three; a mentor card's bookmark; the Records picker's month arrows; the goal popover's Edit; search's group folds and Clear recent searches |
| `icon-muted` | `fg-muted` | Only a ✕ or fold that is never unpressable, and never beside `fg-muted` text (it reads as part of it) |
| `icon-solid` | White disc, dark glyph | The transport's play, the note window's send. `sm`: the `ArrowUp` send inside the mentor panel's, mentor dialog's and note bar's boxes |
| `glass` | The `glass` material | Every page back link (`BackLink`), search's ✕; the mentor panel's and expression dialog's in-surface Back is `icon`. `sm`: only the mentor panel's widen button |
| `launcher` | `glass`, 52px (56px in the phone bar), 26px glyph | Only the mentor panel's corner button |

- **Glyphs are lucide at stroke width 1.5** (set by `LucideProvider`; pass `strokeWidth` to differ) **and 20px**. Set another size with `size-*` on the icon (no `!`); a glyph outside a `Button` always states its `size-*`. Never 24px or larger, except the `launcher` (26px), the mentor's face over a `PageState` (32px) and the play button of the sentence drawer, the mentor dialog and a review question (24px, beside `caption` and `sentence` text).
- **Pressable is white; unpressable is the same at 40%.** Never dim to mean "secondary", never brighten what cannot be pressed. `disabled` also blocks the pointer; use `aria-disabled` or `data-disabled` to dim a control that must keep focus and its `pointerdown` (the mentor's send).
- **An icon button does an action (save, play); its glyph, filled or swapped, shows that the action is done** (a saved expression's filled `Bookmark`), never a round fill behind it. **A setting that stays on or off (Notifications) is a switch**, never an icon button.
- **Playing one sentence is `icon` `sm` with `CirclePlay` / `CirclePause`**; the bare `Play` / `Pause` triangle is only for a filled button, and for stopping your own recording (`Ear` ↔ `Pause`).
- **Buttons draw no focus outline.**
- **Exceptions:**
  - The caption tail's drawer button rests at its line's brightness (`fg-soft` current, `fg-faint` otherwise).
  - The shadowing stop button's clock turns `text-danger` from 0:25.
  - A shadowing result's dim words are `text` `inline` buttons at `text-fg-faint` with a dotted underline.
  - The toast's close is 32px, pinned to the first line.
  - The goal popover's title is its help trigger: `Your goal` and a 12px `CircleQuestionMark`, 24px tall, in the title's `label` `fg-muted`.
  - The pills draw their own tabs (the active one on a flat `bg-scrim/30`) and the phone bar's round button; the header capsule draws search and the account (36px, 20px glyphs, 8px apart) and Records' ‹ › (32px).
- **Not buttons**: segmented controls, Records' tabs, expression and neighbour chips, a `FoldCard`'s heading row, grid cells, the Records date button, menu items.

**Switches** (`src/components/ui/switch.tsx`)

- **A switch is a 44×24 track with a 20px disc carrying a 12px glyph that says what it switches, no text**: off `bg-fg/15` with a white disc, on `bg-fg` with an `on-fg` disc slid right. Its hit area is 32px tall, the height of the `sm` button beside it. A mentor card's Diff, and the account menu's Notifications, where it is only drawn (`SwitchVisual`) and the 44px menu row takes the press.

**Dialogs**

- **A dialog is `min(72rem, 100vw−3rem)` wide and 24px off the screen's bottom from `md` up, and full screen below** (the mentor dialog, the expression dialog); a new dialog never picks its own width. Search, the mentor panel and the note share preview are not dialogs and keep theirs.

**Chips** (a `rounded-full` pill that is pressed or read as one item: an expression, a filter, a tag, a count)

- **A chip's fill is picked by what it sits on, so it reads about 20 levels brighter (of 255) than its container:**

| Container | Chip | Hover | Where |
|---|---|---|---|
| The page, or a card on the page (`bg-scrim/30`), or anything whose shade changes down the page | `bg-fg/10` | `bg-fg/15` | the saved cards' chips, `ListenPill`, Records' expression chips |
| A cover | `bg-fg/20` | `bg-fg/30` | `ListenPill` on an Episodes card |
| `panel`, or `bg-scrim/30` on `panel` (inside a dialog) | `bg-raised` | `bg-fg/15` | the expression dialog's neighbour chips, the mentor panel's quick questions |

- **The table is for pressable chips.** A label that is never pressed (`ResultChip` in the mentor panel's practice results) is `bg-fg/10`, its "other" `bg-fg/5`.
- **Never `bg-raised` on the page or on a card on the page**: it sits within 10 levels of them and disappears.
- **A chip that marks what is open or picked is `bg-highlight text-on-highlight`** on any container.
- **A new container gets its row in this table before a chip goes on it.**

**Floating surfaces** (popovers, menus, confirms, toasts, notices, the mentor bubble, drawers, dialogs, the mentor panel)

- **Nothing floats on a shadow**: no `shadow-*`; the edge is a 1px `border-fg/10` (a bottom sheet's top edge only), and a popover's arrow carries the same border and fill. The glass material's inner shadows are the material, not a shadow.
- **The fill is picked by what the surface opens over:**

| Under it | Fill | Where |
|---|---|---|
| The page, or a card on the page | `bg-panel` | menus, popovers, `ConfirmPopup`, toasts, notices, the mentor bubble, drawers, dialogs |
| `panel` (the mentor panel, the sentence drawer, a dialog) | `bg-page` | the mentor panel's `···` menu, the goal popover, the shadowing hint, the mentor dialog's Analysis sheet |
| A `bg-page` surface on `panel` | `bg-panel` | the goal popover's help |

- **A new container gets its row in this table before a surface opens on it.** Toasts and notices step left of an open mentor panel (`md:mentor-open:`, `wide:mentor-open:`), so they always open on the page.
- **A `···` trigger is `MoreDots` (`src/components/ui/more-dots.tsx`) with no disc when open: its three dots move from a row to one over two in 150ms** (at once under reduced motion). No trigger shows a disc while its popup is open.

**Whole-page states** (`src/components/PageState/index.tsx`)

- **A whole-page state (empty, stopped, error) is `PageState`**, like the page's other states; never a banner or strip.

**Segmented controls** (`src/components/ui/segmented.tsx`)

- **Picking one of a few is `Segmented`**: a `bg-fg/5` frame; options `text-fg-muted` at 400, the picked one `text-fg` at 500 with no fill behind it. One size everywhere: options 32px, the frame 40px, the height of Records' date picker, which sits in the same spot of the top bar. Nothing is picked (`null`) until the value is known. Site navigation and Records' tabs are not segmented controls.

**The sentence drawer and the mentor**

- **Play sits to the left of the line, centered on its first text line.**

**The transport controls**

- **Previous / next dim only at the ends** (`disabled`); every other transport control rests white, except Select lines (`ListChecks`), dimmed while notes are unreachable; while selecting lines for a note everything but ✕, `PencilSparkles` and `Bookmark` is hidden in place (`invisible`).
