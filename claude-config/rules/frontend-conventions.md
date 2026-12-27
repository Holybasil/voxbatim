---
paths:
  - "src/**"
---

## Front-end conventions

- **A business component used by one page lives in a `_components` folder beside that page's `page.tsx`**, as `Name/index.tsx`, imported by relative path. **`src/components/` holds everything else**: components more than one page uses, and layout, cards and primitives even while only one page uses them.
- **All primitives come from `@base-ui/react`.** Do not reintroduce Radix, and do not add a third library. Icons from lucide-react.
- **`Button` composes through Base UI's `render` prop, never shadcn's `asChild`.** The children stay on `<Button>`; children passed to the render element are **silently dropped**.
- **Re-check the slider in a real browser with touch input after any change to it** — nothing automated guards these: a 44px hit area, a thumb that is never hover-gated, press feedback with no delay, and `pointercancel` releasing the press state. `h-11` goes on `Control`; `Thumb` sits inside `Control` and outside `Track`; `aria-label` goes through `getAriaLabel`.
- **Base UI enter and exit animation goes through `data-starting-style` / `data-ending-style` in CSS.** Never wrap those components in Motion.
- **An animation between two known values or a fixed set of keyframes is CSS** (`transition`, `@keyframes` in `globals.css`'s `@theme`, `motion-reduce:`); **only layout (`layout`, `layoutId`), exit (`AnimatePresence`) and height to `auto` use Motion.** Motion renders `m.*` from `motion/react-m` (everything else from `motion/react`) under the one `LazyMotion strict` in `providers/motion-provider.tsx`, which loads `domMax` asynchronously and retries a failed load; `pnpm lint` rejects `motion` and `framer-motion`. Until the features land an `m` element sits at its `initial` state.
- **A variable holding both x and y moves an element through `[translate:var(--x)]`, never `translate-(--x)`**, which uses the variable for each axis.
- **What a Base UI popup shows stays requested until its close completes** (`onOpenChangeComplete(false)`), never gated on `open` alone; otherwise its exit transition shows the loading state.
- **A popup closing for `focus-out` names where focus went in `event.relatedTarget`; `event.target` is what lost it.** Safari does not focus a tapped button, so `relatedTarget` is `null` there; a "keep it open when this control is pressed" check handles both.
- **A scroller never inherits `pointer-events: none`** (iOS then won't scroll it, whatever its children set): a click-through popup gives its scroller `pointer-events-auto` and closes on a press on the scroller itself.
- A Base UI component in an exit transition **stays in the DOM**. A test asserting it is gone waits out the transition or reads `data-ending-style`.
- **Tailwind is v4, configured entirely in `src/app/globals.css`** (`@theme`); there is no `tailwind.config.ts`. Base UI's bundled docs under `node_modules/@base-ui/react/docs/` are written for v4 and work as written. **A class that names nothing compiles to nothing, silently** — to confirm a class is live, grep it in `.next/static/chunks/*.css` after a build.
- UI otherwise follows shadcn's file layout (`components.json`, `components/ui/`). A component added with `shadcn add` arrives using `bg-primary`-style variables and re-adds them to `globals.css`; map it onto the tokens first.
- **A card that stacks layers over a cover clips with `[clip-path:inset(0_round_var(--radius-card))]`, never `overflow-hidden rounded-*`** (`NewEpisodeCard`): the overflow clip cuts each layer separately and leaves the cover as a bright fringe at the edge.
- **Never put text over a masked `backdrop-filter` layer unless the text sits in a positioned element with a higher `z-index` (`ChromeFrame`'s bars, `z-bar` over `z-edge`), and never put `filter` and a mask on one element** — Safari drops the blur in both. A faded blur is a blurred copy underneath and the sharp layer above masked (`FadedCover`), and the card's clipping element carries `transform-gpu`, or iPad Safari blurs each 512px tile apart and leaves a hard vertical edge; never `transform-gpu` on the blurred copy alone, which iPad draws above its siblings. Judge it in iOS/iPadOS Safari (device or simulator); headless WebKit draws no `backdrop-filter`.
- Test helpers must not be named `use*`.
- **Reuse an existing component, hook or helper before writing a new one**, extending it when it is close; keep each one small enough to read in one pass.
- **A new behavior goes where something checks it.** A pure function's behavior is a vitest case beside it; a "never X / only Y" the code can show is an ESLint rule in `eslint.config.ts` (or a `scripts/check-*.ts` check) whose message says what to use instead. Only what neither can check is written into the feature's rule file (`episode.md`, `records.md`, …): one short bullet, no reason or history. `pnpm lint` caps those files' size (`check-rule-size.ts`).
