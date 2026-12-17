---
paths:
  - "src/**"
---

# Design

How a control looks (buttons, switches, dialogs, chips, floating surfaces, segmented controls) is in [design-components.md](./design-components.md), which loads with the UI files (components, `.tsx`, `.css`), not `src/lib/` or the API. **A mockup follows both files as much as shipped code does.**

## Intent

Voxbatim is a personal space for listening, reading, remembering and practicing. It feels like a night reading room: one warm gray, the words are the only bright thing. It is a reading instrument, never an analytics dashboard, a gamified course or a generic AI chat.

## Judgement

**Before introducing or modifying any UI element, shipped or in a mockup, ask:**

1. **Does this element provide meaningful value?**
   - Every word earns its place: **text appears only where the reader would otherwise not know what to do or what they see**; no label prefixes, nothing that restates the element ("continue listening" under a progress bar). UI copy is a few words, never an em dash.
   - Show what the reader needs from the data, never every field there is.
2. **Is this information already available elsewhere?**
   - A fact is shown once per screen; text never repeats what a number, chip or another element already shows.
3. **Can the same meaning be communicated with less visual complexity?**
   - The lightest surface that holds it: inline before popover, popover before dialog. A card is only an object of its own (an episode tile, a note, the episode at the top of its notes page, a question, a fold); a section is never wrapped in one, and surfaces never nest.
   - One separator per boundary: space or a divider, never both.
   - A remove either asks in a popover on its own button or happens at once with an undo ring; never a modal.
   - Nothing imitates a material: no paper, signature, italic, drop shadow or border-and-shadow depth. A translucent surface uses the existing glass material, which belongs to navigation and floating controls, never to content.
4. **Does the hierarchy reflect the actual importance of the content?**
   - The sentence, expression, note or episode is the focal point; controls support it and never become the composition.
   - Content carries the color; the interface stays gray and white. Color appears only as meaning on a small mark (an icon, a chip, the caption highlight, a note's tint); headings, surfaces and buttons stay `fg` on gray, except the `danger` confirm that removes and the shadowing clock's warning.
   - Hierarchy comes from the existing text roles and brightness, never a new size, weight or face; text the reader needs is never `fg-faint`.
   - What cannot be pressed never looks pressable; what can be pressed shows it without hover.
5. **Does the layout follow the content naturally?**
   - The reading order is decided before the components, and stays the same on iPad and phone.
   - Related things sit closer than unrelated ones, judged by the visible text, not the boxes.
   - Prose sits in a readable column capped by a width token; a wide screen is never filled with stretched text, equal-height cards or columns made to fill it.
   - The iPad in landscape is the primary screen; the phone layout is derived from it.
6. **Does this feel personally considered or mechanically generated?**
   - Personality lives in the words, not the styling: the mentor sounds like someone through one specific sentence, never through decoration.
   - The reader's own answer, sentence or note stays where it was when a result arrives; feedback appears in its own place.
   - An action sits beside the object it acts on.
7. **Would removing this element improve the experience?**
   - A change first looks for something to remove or hide in place before it adds.
   - Supporting detail (history, long lists, explanations) may fold away; the main conclusion and the action it needs never do.
   - A section that matters only with content does not render; an expected list that is empty says how it fills; a quiet day gets one useful sentence or an empty state, never padding. This is about what the mentor says: figures are facts and show even at 0.
8. **Does the result still feel like Voxbatim?**
   - A new piece starts from the closest existing component and its classes. A size, color, spacing or width is never a bare number: a value no token gives is proposed as a new design token (a CSS variable in `@theme`, named by role).
   - Look first at: page shell and navigation (`PageShell`, `PageHeader`, `ChromeFrame`, `SiteNav`); episode lists and covers (`EpisodeRow`, `ContinueCard`, `ListenPill`, `NotesList`); notes and quotes (`NoteCard`, `MentorLine`); captions and playback (`PodcastRollingCaptions`, `SentenceDrawer`, `SentencePlay`); review (`QuestionCard`); records and folding groups (Records' `parts.tsx`, `DayRecord`, `WeekRecord`, `FoldCard`); waiting and empty states (`PageState`, `SummaryBody`, `ui/skeleton`, `ui/thinking-dots`).

## Foundations

**Color**

- **Colors are the `@theme` tokens**: `fg`, `fg-soft`, `fg-muted`, `fg-faint`, `on-fg`, `page`, `panel`, `raised`, `scrim`, `danger`, `danger-fill`, `success`, `learned`, `fresh`, `caution`, `highlight`, `on-highlight`, `focus`, `accent`, with `/NN` for opacity. `pnpm lint` rejects arbitrary values but **not Tailwind's own palette** (`text-stone-200`), so review keeps those out. **A new size or color token goes in both `@theme` and the lists in `src/lib/utils.ts`.**

**Typography**

- **Every size is a role with one size and line height everywhere, and the weight the table gives.** Line height comes with the token; never `leading-*`, `tracking-*` or `text-X/N` beside it. `pnpm lint` rejects them and arbitrary sizes, except the letter spacing listed in `TRACKING` in `scripts/check-design-tokens.mjs` (the mentor's uppercase headings).

| Token | iPad (≥ `md`) | Phone | Role (weight) |
|---|---|---|---|
| `title` | 28 / 36 | 24 / 32 | A page's title in `PageHeader`, a channel's name on its page (500) |
| `caption` | 24 / 42 | 18 / 28 | Caption rows, the line in the sentence drawer and the mentor, the numbers in Records' activity cells (400) |
| `heading` | 20 / 28 | 20 / 28 | Section headings, a `/notes` row's note count (500); the main line of a whole-page empty state (`PageState`) and the episode's name at the top of `/notes/<slug>`, the two at 400 |
| `sentence` | 20 / 28 | 18 / 28 | A line to study in a list: a saved card in Records' Saved tab, a review question and its blank (400) |
| `lead` | 18 / 28 | 16 / 24 | Only the translation of the drawer's and the mentor's line (400) |
| `body` | 16 / 24 | 16 / 24 | Running text, an episode's or channel's name on a card or list row (home's Continue and Episodes, `EpisodeRow`, `ChannelCard`), the mentor's explanations and the conversation, a search result's name, inputs, translations of `sentence` lines, example sentences (400); popover titles, expression names and the episode page's title (`PageHeader size="body"`) (500) |
| `meta` | 14 / 20 | 14 / 20 | Secondary information, the show name and date under or over a card's or row's name, error states and the inline empty states, popover bodies, `md` / `lg` buttons, chips, segmented controls, Records' tabs, toasts (400; controls 500) |
| `label` | 12 / 16 | 12 / 16 | The Records picker's weekday initials and legend, a `FoldCard`'s hint, the listen pill, the mentor's and a review result's uppercase headings (`MentorDialog/Section`), `sm` buttons |

- **A phone changes sizes only in the one `@media (width < 48rem)` block in `globals.css`**, which redefines the tokens. A size never sits behind a variant (`md:text-body`, `hover:text-meta`); `pnpm lint` rejects it.
- **A translation is one step below its English** (`caption` → `lead`, `sentence` → `body`, `body` → `meta`) and `text-fg-muted`; one under its own heading (a review result's Translation) is `text-fg-soft`.
- **Two weights: `font-normal` and `font-medium`.** `pnpm lint` rejects the others and `font-[…]`. Do not use `<strong>` or `<b>`, which are bold.
- **Text inputs are `body` or larger**: below 16px iOS Safari zooms the page when one is focused.
- **Figures are `font-num`** (Open Sans): time codes, durations, counts and `+N`; a count inside a sentence written in JSX is wrapped in `<span className="font-num">`. Dates and counts inside a message built as a string (an error banner) keep the text face.
- **Chinese renders in LXGW WenKai GB** (`lxgw-wenkai-gb-web`, regular only, so Chinese at 500 shows at 400), through `--font-sans` after Afacad Flux and the emoji fonts; in Chinese (`[lang|="zh"]`) `“”` come from it too, through the `LXGW WenKai GB Quotes` face (U+201C–201D only), and `‘’ — … ·` from Afacad Flux; an element with another `lang` inside goes back to `--font-sans`. **Never import its stylesheet statically**: `ChineseFont` `import()`s it (`assets/css/chinese-font.css`, which also holds the quotes face) after `load`, on idle or within 2s, and stays in the root layout so a client-side navigation never cancels the load.

**Spacing**

- **Spacing between elements uses seven steps: 4 / 8 / 12 / 16 / 24 / 32 / 48px** (Tailwind `1 2 3 4 6 8 12`) for padding, margin, `gap` and `space-*`. `pnpm lint` rejects any other value. A value derived from a size rather than chosen as a gap (a 44px control, a text line, the corner button's width) goes in `DERIVED_SPACING` in `scripts/check-design-tokens.mjs`; negative margins and positioning are not checked.

**Corners**

- **Corners come only from five roles in `@theme`, picked by what the thing is**:

| Role | Size | For |
|---|---|---|
| `rounded-mark` | 2px | A mark inside text, a skeleton line, a bar in the Records picker |
| `rounded-cover` | 4px | A cover or its placeholder, a channel's stacked edges, the share preview from `md` up |
| `rounded-row` | 6px | The fill of a pressable row or cell, an input |
| `rounded-card` | 8px | A card on a page, a chat bubble, a mentor expression card, a note's caption group, every popover, menu, toast and notice |
| `rounded-panel` | 12px | The mentor panel, a drawer, a dialog from `md` up, a bottom sheet's top edge, a bottom input bar |

- Buttons, chips, segmented controls and switches are `rounded-full`. `pnpm lint` rejects Tailwind's own steps, a bare `rounded`, arbitrary values and a `var(--radius-…)` that is not a role. A new role goes in both `@theme` and `src/lib/utils.ts`.

**Stacking**

- **Stacking order comes only from the `--z-index-*` layers in `globals.css`, named by role, never by component**, in two lists, each numbered 1, 2, 3… from bottom to top:
  - **Page layers**, for what is portalled to `<body>` or fixed at the root: `panel` (a non-modal side panel and its launcher), `sheet` (a drawer), `modal` (a dialog, search), `modal-nested` (a dialog opened from a dialog), `top-band`, `popup` (popovers, menus), `toast`.
  - **Element layers**, inside one element that is its own stacking context (a `fixed` frame, a dialog's popup, an `isolate` parent), restarting in each: `under`, `raised`, `edge` (a blurred scroll edge), `bar`, `float` (a button floating over content), `cover` (something filling the frame).
- Reuse the layer of the role; add a layer only for a new role, in its place in the list, shifting the numbers after it. A class names its layer (`z-popup`, `before:z-edge`); `pnpm lint` rejects any other `z-index`, in a class, under `@apply`, from script or in CSS.

## Layout

- **Every page's content is capped at 1200px and centered (`max-w-page`)**, so desktop and tablet share one layout: a wrapper inside `PageShell`'s `<main>`, a list page's own top bar, and `PageHeader`'s row on the episode page. The bars themselves stay full width so the scrollbar and wheel area are the whole window; the tab row is not capped. The episode page's transport is `max-w-312`, the same 1200px plus the header's padding, because it carries its own padding. Its cover sits in `PageHeader`'s `leading` slot, 32px (36px from `md`), beside a `heading`-size title.
- **Page content sits 16px from the screen's sides on a phone and 24px from `md` up**: `PageShell`, `PageBar`, `SiteHeader`, `PageHeader`, the transport, the caption rows and `NoteBar` (`px-4 md:px-6`); a phone bleed to the edge is `-mx-4 px-4`.
- **A top bar is 32px above the first thing under it**, measured from the bar's edge to the first visible element; **under a page's second bar it is 24px from the bottom of that bar's 44px controls** (18px from its edge, `--content-gap` on `site-frame`, which the header blur's fade follows). Items rendered from one list (`map`) are spaced by the container's `gap` (a virtualised list by its virtualizer's `gap`), never their own padding or margin, except: padding that is a row's tap area (`SavedBefore`); items separated by divider lines; items with their own fill or hover; the caption rows; and `line-clamp` boxes, where `gap` does not apply. Elsewhere, never add a wrapper element only to use `gap`.
- **A list row is inset 4px inside the column on both sides** (`EpisodeRow`'s `px-1`), with no divider between rows that carry a cover.
- **An episode's channel goes above its name** wherever both show (`EpisodeRow` with the date after it, the Continue card, search); what is the reader's own (Finished) goes below.
- Every page keeps 96px under its content for the mentor button from `tablet` up.

## Waiting

- **Pick the look by what is waited for:**

| Waiting for | Look |
|---|---|
| A first load whose structure is known | A skeleton in the result's shape (`ui/skeleton.tsx`, still under reduced motion), also for rows appended to a list |
| A first load whose content can't be predicted (Review) | One centered `LoaderCircle`, spinning (`ui/page-spinner.tsx`) |
| A background refresh | The content already shown stays; never a whole-page loading |
| A pressed control | `LoaderCircle`, spinning, in place of its glyph (a button with a fill keeps it; one without stays without), and at the foot of a column loading more |
| An AI answer | `ThinkingDots` |

- **What waits on the nightly job (Records' pending Summary) is not a load: it is an empty state (`PageState` in-flow, the mentor's line), never a skeleton.**
- **A control whose look does not depend on the data (an icon button) shows at once; only what it opens waits.**
