"use client"

import { useVirtualizer } from "@tanstack/react-virtual"
import clsx from "clsx"
import { ArrowDown, ArrowUp, BigWave, Check, MessageCircle, Plus } from "lucide-react"

import { Fragment, useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState } from "react"

import { useChromeInsets } from "@/components/ChromeFrame"
import { SAVED_MARK, renderParts } from "@/components/caption-parts"
import { Button } from "@/components/ui/button"
import { useKeyboardInset } from "@/hooks/use-keyboard-inset"
import { useMediaQuery } from "@/hooks/use-media-query"
import { spokenWordCount, timedCaption } from "@/lib/caption-words"
import { crashSwitch } from "@/lib/crash-switch"
import { sans } from "@/lib/fonts"
import { followFrames } from "@/lib/frame-line"
import { lineIndexAt } from "@/lib/line-index"
import { markSpans } from "@/lib/marked-caption"
import { viewSpot } from "@/lib/mentor-page-context"
import { useUnits } from "@/lib/units-sync"
import { usePodcastStore } from "@/providers/podcast-store-provider"
import { usePageContext } from "@/stores/page-context"
import { type PodcastStore } from "@/stores/podcast"
import { labelExcerpt, transToSeconds } from "@/utils"

import { type EpisodeNotes, type NoteFlow } from "../episode-notes"
import {
  BLOCK_CLASS,
  COLUMN_CLASS,
  LINE_CLASS,
  ROW_CLASS,
  SENTENCE_CLASS,
  TAIL_CLASS,
  measureRowHeights,
} from "./row-heights"

const ROW_ESTIMATE = { wide: 73, narrow: 87 }
const FIRST_PAINT_RECT = { width: 820, height: 1180 }
const CAPTION_FONT = `400 24px ${sans.style.fontFamily}`

const RESIZE_SETTLE_MS = 150

/** Keys that scroll the container, now that rows themselves are not focusable. */
const BACK_TO_CURRENT_TRANSITION =
  "opacity 300ms cubic-bezier(0.25, 0.1, 0.35, 1), translate 250ms var(--ease-spring-lift), background-color 150ms cubic-bezier(0.4, 0, 0.2, 1)"
const SCROLL_KEYS = new Set(["ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End"])

/**
 * How long a click on a sentence waits before it is treated as "seek here".
 *
 * Clicking the sentence to play and double-clicking a word to look it up are the same first event:
 * at that click the selection is still collapsed and the pointer has not moved, so nothing about it
 * decides which gesture is underway. The only thing that separates them is what happens next, so
 * the play is scheduled rather than performed and a second click cancels it.
 *
 * 250ms is the usual double-click threshold and the whole cost of the feature — playback starts a
 * quarter second after the tap. Longer starts to feel broken; shorter starts to miss slow taps.
 */
const DOUBLE_CLICK_GRACE_MS = 250

/**
 * How long the scrolling has to stop before following is allowed to resume.
 *
 * Long enough that a flick with momentum is one gesture rather than several, short enough that
 * letting go and looking at the current line brings the captions back without a wait. Momentum
 * scrolling on a trackpad emits events for a few hundred milliseconds after the fingers lift, so
 * anything much under this re-attaches mid-glide and fights the reader.
 */
const REATTACH_IDLE_MS = 400

const CHROME_GAP = 32
const LAUNCHER_CLEARANCE = 48

const PodcastRollingCaptions = props => {
  crashSwitch("captions")
  const {
    onJumpToTime,
    onPlayFromTime,
    readCurrentTime,
    transcriptSegments,
    slug,
    wordOffsets,
    wordsPending,
    drawerActionsRef,
  } = props
  const notes: EpisodeNotes = props.notes
  const flow: NoteFlow = props.flow
  const {
    progress,
    lineIndex,
    changeLineIndex,
    drawerOpen,
    drawerLine,
    openDrawer,
    noting,
    noteCardId,
    openNoteCard,
    closeNoteCard,
    followRequest,
  } = usePodcastStore<PodcastStore>()
  const selecting = noting !== null
  const selection = noting?.range ?? null
  const writingEnd = noting?.stage === "write" ? noting.range.end : null
  const keyboard = useKeyboardInset(writingEnd !== null)

  const units = useUnits()
  const savedBySentence = useMemo(() => {
    const saved = new Map<string, { whole: boolean; spans: string[] }>()
    for (const unit of units.rows) {
      if (unit.slug !== slug) continue
      const entry = saved.get(unit.sentenceText) ?? { whole: false, spans: [] }
      if (unit.selectedText === null || unit.kind === "sentence") entry.whole = true
      else entry.spans.push(unit.selectedText)
      saved.set(unit.sentenceText, entry)
    }
    return saved
  }, [units.rows, slug])

  const wide = useMediaQuery("(min-width: 48rem)", true)
  const insets = useChromeInsets()
  const rowHeights = useRef<number[] | null>(null)
  const virtualizer = useVirtualizer({
    count: transcriptSegments.length,
    getScrollElement: () => parentRef.current as Element,
    /*
     * Every row's real height, measured up front by `measureRowHeights` before any of them renders.
     * ROW_ESTIMATE, the mean row height across every shipped episode, stands in only until that first
     * measurement, which waits for the caption font to load.
     */
    estimateSize: index => rowHeights.current?.[index] ?? ROW_ESTIMATE[wide ? "wide" : "narrow"],
    paddingStart: insets.top + CHROME_GAP,
    paddingEnd: insets.bottom + CHROME_GAP + LAUNCHER_CLEARANCE + keyboard.covered,
    scrollPaddingStart: (insets.top - insets.bottom) / 2,
    initialRect: FIRST_PAINT_RECT,
    initialOffset: () =>
      lineIndex > 0
        ? Math.max(
            0,
            insets.top +
              CHROME_GAP +
              (lineIndex + 0.5) * ROW_ESTIMATE[wide ? "wide" : "narrow"] -
              window.innerHeight / 2,
          )
        : 0,
    enabled: true,
  })
  const parentRef = useRef<HTMLDivElement | null>(null)
  const initialIndex = useRef(lineIndex)
  /** Whether captions follow the playhead. Manual scrolling detaches; a row's play button or "back to current" reattaches. */
  const [isFollowing, setIsFollowing] = useState(true)

  /*
   * Telling programmatic scrolling apart from user scrolling — by listening for the gesture itself.
   *
   * - virtualizer.scrollToIndex only sets scrollTop; it never dispatches wheel / touchmove / keydown,
   *   so those events are a clean signal of intent
   * - Comparing scroll position against an expected value does NOT work: scroll events coalesce,
   *   programmatic scrolling dispatches scroll too, and measureElement shifts scrollTop on its own
   *   as row heights are measured. False detachments during playback are worse than a missed case.
   *
   * **That last clause is weaker than it reads, and the qualifier matters to anyone reopening this.**
   * It was written when detaching was permanent. `scheduleReattachCheck` now re-attaches 400ms after
   * scrolling settles if the current line is fully in view — and a false detachment *while following*
   * always meets that test, because following has just centred the row. The cost is one or two skipped
   * re-centres, not a list that never moves again. The rule stands on the reading being unreliable; it
   * no longer stands on the consequence being severe.
   */
  const leaveFollowing = useEffectEvent(() => {
    setIsFollowing(false)
    scheduleReattachCheck()
  })

  useEffect(() => {
    const el = parentRef.current
    if (!el) return

    // Keyboard users scroll with arrows / PageUp / Home once focus is on the container or on any
    // caption button inside it — rows themselves are no longer focusable.
    const onKeyDown = e => {
      if (SCROLL_KEYS.has(e.key)) leaveFollowing()
    }

    /*
     * Dragging the scrollbar is manual browsing too.
     *
     * - pointerdown bubbles up from caption rows, so offsetX is wrong (it is relative to the target);
     *   use clientX relative to the container instead — the scrollbar sits in [clientWidth, offsetWidth)
     * - **It only fires where the scrollbar occupies layout width** — Windows / Linux, or macOS with
     *   "always show scroll bars" turned on. Under macOS's default overlay scrollbars offsetWidth ===
     *   clientWidth, so the test is false by construction, and the browser draws that scrollbar itself
     *   without dispatching a single DOM pointer event, so there is nothing else left to listen to.
     *
     * **A decision rather than a gap.** The reader this was built for uses a trackpad, which emits `wheel` and detaches on the
     * first branch above, so the gesture this branch exists for never occurs. That is what settled it.
     * Whether an overlay scrollbar can even be grabbed before a wheel scroll reveals it was never
     * tested, and the decision deliberately does not rest on it.
     *
     * If it ever does need fixing, the cheapest route is not a different detector: give this container
     * a `::-webkit-scrollbar` width and Blink/WebKit renders a classic, layout-occupying scrollbar even
     * on macOS, at which point the line below starts firing unchanged. It costs a permanent scrollbar
     * gutter in the reading view and does nothing for Firefox.
     */
    const onPointerDown = e => {
      if (e.clientX - el.getBoundingClientRect().left > el.clientWidth) leaveFollowing()
    }

    const onGesture = () => leaveFollowing()
    el.addEventListener("wheel", onGesture, { passive: true })
    el.addEventListener("touchmove", onGesture, { passive: true })
    el.addEventListener("keydown", onKeyDown)
    el.addEventListener("pointerdown", onPointerDown)
    return () => {
      el.removeEventListener("wheel", onGesture)
      el.removeEventListener("touchmove", onGesture)
      el.removeEventListener("keydown", onKeyDown)
      el.removeEventListener("pointerdown", onPointerDown)
    }
  }, [])

  const followPlayhead = useEffectEvent((playhead: number) => {
    const nextLineIndex = transProgressToLineIndex(playhead)
    // The highlight always follows the playhead — only the scroll position detaches, not "which line is current"
    changeLineIndex(nextLineIndex)
    // align:"center", not the default "auto". Auto scrolls only far enough to make the row visible,
    // which parks the current line against the bottom edge — fine when a row was one 45px line, but
    // a row is now 68px+ and taller still with a translation, so the line being read ends up half
    // cut off with nothing after it in view.
    if (isFollowing && !notingRef.current) virtualizer.scrollToIndex(nextLineIndex, { align: "center" })
  })

  useEffect(() => {
    followPlayhead(progress)
  }, [progress])

  useEffect(() => {
    virtualizer.scrollToIndex(lineIndexRef.current, { align: "center" })
  }, [virtualizer])

  /*
   * The sweep runs off the audio element's own clock, not off `progress`.
   *
   * `progress` is written by `timeupdate`, which fires ~4/sec — up to 250ms stale against a median
   * word of 300ms, so a word would light anywhere up to most of the way through itself. That is
   * visible: the first version of this was reported as words lighting after they had been said.
   * Reading `currentTime` per frame costs one number comparison and is exact.
   *
   * **What this holds is the raw audio clock, not an elapsed-within-the-line figure, and that
   * separation is the point.** The row computes its own elapsed from whichever sentence it is
   * rendering, so the value on screen is always measured against the right line. The loop below
   * only decides *when* to re-render. Storing elapsed here instead let a stale line reach the
   * screen: elapsed measured against the old line's start, rendered against the new line's offsets,
   * which over-lights the row for a frame.
   *
   * **The same loop decides which line is current**, from the same reading, so a line becomes
   * current on the frame its start is reached instead of on the next `timeupdate`.
   * `followPlayhead` still runs on `progress`: it alone skips gaps, re-centres after following
   * resumes, and keeps the line moving where frames stop.
   *
   * **It re-renders on the word boundary, not on the frame** — `spokenWordCount` is the same
   * function the render uses — plus once whenever the line changes, so a new sentence lights its
   * first word without waiting for the next boundary. About three re-renders a second, fewer than
   * `progress` already causes.
   *
   * Nothing here needs to know whether audio is playing: paused, `currentTime` stops moving and the
   * count stops changing. A seek is picked up on the next frame for the same reason.
   */
  const [audioSeconds, setAudioSeconds] = useState(0)
  const sweptTo = useRef({ line: -1, count: -1 })

  const followFrame = useEffectEvent((index: number) => {
    changeLineIndex(index)
    if (isFollowing && !notingRef.current) virtualizer.scrollToIndex(index, { align: "center" })
  })

  useEffect(() => {
    if (!readCurrentTime) return
    const frameLine = followFrames(readCurrentTime(), lineIndexRef.current)
    let frame = requestAnimationFrame(function tick() {
      frame = requestAnimationFrame(tick)
      const seconds = readCurrentTime()
      const { line, changed } = frameLine(transcriptSegments, seconds)
      if (changed) followFrame(line)
      const segment = transcriptSegments[line]
      const offsets = segment && wordOffsets[line]
      if (!offsets) return
      const count = spokenWordCount(offsets, (seconds - transToSeconds(segment.startTime)) * 1000)
      if (line === sweptTo.current.line && count === sweptTo.current.count) return
      sweptTo.current = { line, count }
      setAudioSeconds(seconds)
    })
    return () => {
      cancelAnimationFrame(frame)
      // Clear the marker as well as the handle. React's dev double-invoke runs mount → cleanup →
      // mount on the same instance, so a ref left holding the old reading would make the next loop
      // skip the first boundary it sees.
      sweptTo.current = { line: -1, count: -1 }
    }
  }, [readCurrentTime, transcriptSegments, wordOffsets])

  const handleBackToCurrent = () => {
    setIsFollowing(true)
    // Must scroll explicitly here: while paused there is no timeupdate, so the effect above never runs
    virtualizer.scrollToIndex(lineIndex ?? 0, { align: "center" })
  }

  const followFromRequest = useEffectEvent(() => handleBackToCurrent())
  useEffect(() => {
    if (followRequest > 0) followFromRequest()
  }, [followRequest])

  const transProgressToLineIndex = (playhead: number) =>
    lineIndexAt(transcriptSegments, playhead, initialIndex, onJumpToTime)

  const handlePlayFromLineIndex = index => {
    setIsFollowing(true)
    virtualizer.scrollToIndex(index, { align: "center" })
    onPlayFromTime(transcriptSegments[index].startTime)
  }

  /*
   * One pending play at a time, held on the component rather than per row: rows unmount as they
   * scroll out of the virtual window, and a timer owned by a row would be orphaned rather than
   * cancelled.
   */
  const pendingPlay = useRef<ReturnType<typeof setTimeout> | null>(null)

  const cancelPendingPlay = () => {
    if (pendingPlay.current === null) return
    clearTimeout(pendingPlay.current)
    pendingPlay.current = null
  }

  useEffect(() => cancelPendingPlay, [])

  const handleSentenceClick = (index, e) => {
    if (notingRef.current) return
    e.stopPropagation()
    /*
     * Order matters. Every path that gives up has to cancel first, or the *first* click's timer
     * outlives the decision and seeks anyway — which is precisely the double-tap-jumps-the-playhead
     * bug this is here to prevent.
     */
    // detail counts clicks in the current sequence, so anything past the first means "selecting".
    if (e.detail > 1) return cancelPendingPlay()
    // Drag-selection is decidable synchronously: by the time click fires there is a live selection.
    if (!document.getSelection()?.isCollapsed) return cancelPendingPlay()

    cancelPendingPlay()
    pendingPlay.current = setTimeout(() => {
      pendingPlay.current = null
      handlePlayFromLineIndex(index)
    }, DOUBLE_CLICK_GRACE_MS)
  }

  /*
   * Where the current line sits relative to the viewport: -1 above it, 1 below it, 0 fully inside.
   *
   * This reads scroll geometry, which the listener above deliberately refuses to do — but for a
   * different job. That one asks "did the user scroll?", where position comparison is unreliable
   * because scroll events coalesce and measureElement moves scrollTop on its own. This one only
   * asks "where is the row now?", which is exactly what a rect comparison answers, and a wrong
   * answer costs a mis-drawn arrow rather than a false detachment.
   *
   * "Inside" means fully inside. A half-cut row is not one you can read, so it still gets the
   * prompt, and the strict test has no band where a pixel of scrolling flickers the button.
   */
  const [currentLineOffset, setCurrentLineOffset] = useState(0)
  /** Read by the scroll listener, which subscribes once and so cannot close over `lineIndex`. */
  const lineIndexRef = useRef(lineIndex)
  const insetsRef = useRef(insets)
  const isFollowingRef = useRef(isFollowing)
  const notingRef = useRef(selecting)
  const scrollBeforeWriting = useRef<number | null>(null)
  const measureHost = useRef<HTMLDivElement | null>(null)

  const readCurrentLineOffset = (): -1 | 0 | 1 | null => {
    const el = parentRef.current
    if (!el) return null
    const index = lineIndexRef.current
    const box = el.getBoundingClientRect()
    const container = { top: box.top + insetsRef.current.top, bottom: box.bottom - insetsRef.current.bottom }
    const row = el.querySelector(`[data-index="${index}"]`)
    if (row) {
      const rect = row.getBoundingClientRect()
      if (rect.top >= container.top && rect.bottom <= container.bottom) return 0
      return rect.top < container.top ? -1 : 1
    }
    /*
     * Not in the DOM, so the row is outside the window — and "which side" has to be decided against
     * the DOM as well.
     *
     * This used to ask `virtualizer.getVirtualItems()`, and the two sources disagree for exactly one
     * commit after a scroll: the virtualizer recomputes its window from scrollTop straight away,
     * React paints a frame later. Land a measurement inside that gap with the reader scrolled back
     * to the top and the model already lists row 0 while the DOM does not — so `index <
     * rendered[0].index` is `0 < 0`, false, and the prompt appears with a **down** arrow pointing at
     * a line sitting at the top of the viewport.
     */
    const rendered = el.querySelectorAll("[data-index]")
    // Nothing rendered yet. Claim visible rather than leaving the last answer standing: a prompt
    // drawn from a stale reading points somewhere the line is not.
    if (!rendered.length) return 0
    const first = Math.min(...[...rendered].map(node => Number((node as HTMLElement).dataset.index)))
    return index < first ? -1 : 1
  }

  const publishView = () => {
    const el = parentRef.current
    if (!el) return
    const box = el.getBoundingClientRect()
    const top = box.top + insetsRef.current.top
    const bottom = box.bottom - insetsRef.current.bottom
    let first = Infinity
    let last = -Infinity
    for (const row of el.querySelectorAll<HTMLElement>("[data-index]")) {
      const rect = row.getBoundingClientRect()
      if (rect.top < top || rect.bottom > bottom) continue
      const index = Number(row.dataset.index)
      first = Math.min(first, index)
      last = Math.max(last, index)
    }
    const texts = transcriptSegments.map(segment => segment.text)
    const spot = first <= last ? viewSpot(slug, texts, first, last) : null
    if (spot) usePageContext.getState().setView(spot)
    else usePageContext.getState().clearView(slug)
  }

  const viewTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const scheduleViewRead = () => {
    if (viewTimer.current) clearTimeout(viewTimer.current)
    viewTimer.current = setTimeout(() => {
      viewTimer.current = null
      if (!isFollowingRef.current) publishView()
    }, REATTACH_IDLE_MS)
  }

  const measureCurrentLine = () => {
    const offset = readCurrentLineOffset()
    if (offset !== null) setCurrentLineOffset(offset)
  }

  /*
   * One measurement per frame, whoever asked for it.
   *
   * Scrolling is not the only thing that moves the row relative to the viewport: the virtualizer
   * mounts and unmounts rows in a render of its own, and that render is not followed by another
   * scroll event. Measuring only on scroll left the previous answer standing — the prompt kept
   * showing after the reader had scrolled the current line back into view, and nothing would take it
   * down until the next scroll or the next `timeupdate`. While paused there is no `timeupdate`, so
   * "until the next scroll" meant "indefinitely".
   *
   * Measured: five consecutive samples over 250ms with row 0 fully inside the viewport and the
   * prompt still up.
   */
  const measureFrame = useRef(0)
  const scheduleMeasure = () => {
    if (measureFrame.current) return
    measureFrame.current = requestAnimationFrame(() => {
      measureFrame.current = 0
      measureCurrentLine()
    })
  }

  /**
   * Once the reader stops scrolling, following resumes if the current line is back in view.
   *
   * Detaching used to be permanent, and the state was invisible whenever the current line happened
   * to be on screen — because the prompt only appears when it is *not*. Scroll away and back and the
   * captions would never move again, with nothing anywhere saying why. Measured: twenty-two seconds
   * of playback with the highlight stepping 46 → 47 → 48 and the list frozen.
   *
   * **The check waits for the scroll to settle, and that is not a detail.** Re-attaching the moment
   * the line is visible makes the list impossible to scroll at all: a small drag leaves the current
   * line on screen, following comes straight back, and the next `timeupdate` re-centres it within a
   * quarter of a second. Waiting until the reader stops means a scroll that ends with the line off
   * screen stays detached — and "detached" now means what a reader can see, rather than a flag they
   * were never told about.
   */
  const idleTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const scheduleReattachCheck = () => {
    if (idleTimer.current) clearTimeout(idleTimer.current)
    idleTimer.current = setTimeout(() => {
      idleTimer.current = null
      /*
       * A live selection keeps following off regardless. Picking a word on a tablet auto-scrolls the
       * container, which lands here — and re-attaching would move the host row out from under the
       * selection and the virtualizer would unmount it, taking the selection with it.
       */
      const choosing = document.getSelection()?.isCollapsed === false
      if (!choosing && !notingRef.current && readCurrentLineOffset() === 0) setIsFollowing(true)
      else if (!isFollowingRef.current) publishView()
    }, REATTACH_IDLE_MS)
  }

  /*
   * Subscribed once, for the lifetime of the component.
   *
   * Putting `lineIndex` and `progress` in the deps here re-ran the whole effect on every timeupdate
   * — measured at 15 add/removeEventListener pairs over three seconds of playback, for a listener
   * whose identity never needed to change.
   *
   * Coalesced to one measurement per frame by `scheduleMeasure`. Scroll fires faster than that, and
   * each measurement is two getBoundingClientRect reads plus a querySelector, so an unthrottled
   * handler forces layout repeatedly inside a single frame while the reader drags through 850 rows.
   */
  const onScroll = useEffectEvent(() => {
    scheduleMeasure()
    scheduleReattachCheck()
  })

  useEffect(() => {
    const el = parentRef.current
    if (!el) return
    const handleScroll = () => onScroll()
    el.addEventListener("scroll", handleScroll, { passive: true })
    return () => {
      el.removeEventListener("scroll", handleScroll)
      /*
       * Cleared, not merely cancelled — the ref outlives this cleanup.
       *
       * React's dev double-invoke runs mount → cleanup → mount on the *same* instance, so these
       * refs survive it. `scheduleMeasure` bails while `measureFrame.current` is non-zero, so a
       * cancelled-but-uncleared handle wedges it for the lifetime of the page: no measurement runs
       * again, `currentLineOffset` keeps its initial 0, and `showBackToCurrent` can never become
       * true. Measured in `pnpm dev`: scrolled to 948px with the current line off screen and out of
       * the DOM, playing, and no prompt on either the first or the second visit. A production build
       * mounts once, which is why the same sequence measured clean there four times running.
       */
      if (measureFrame.current) {
        cancelAnimationFrame(measureFrame.current)
        measureFrame.current = 0
      }
      // Harmless today — `scheduleReattachCheck` reassigns unconditionally — but kept symmetric so
      // the rule above holds for both handles rather than for whichever one last caused a bug.
      if (idleTimer.current) {
        clearTimeout(idleTimer.current)
        idleTimer.current = null
      }
      if (viewTimer.current) {
        clearTimeout(viewTimer.current)
        viewTimer.current = null
      }
    }
  }, [])

  useEffect(() => {
    if (isFollowing) usePageContext.getState().clearView(slug)
  }, [isFollowing, slug])

  useEffect(() => () => usePageContext.getState().clearView(slug), [slug])

  const afterRelayout = useEffectEvent(() => {
    if (!isFollowingRef.current) scheduleViewRead()
  })

  /*
   * After every render, with no dependency array, and that is the point rather than an oversight.
   *
   * Three unrelated things move the current line relative to the viewport: playback (which produces
   * no scroll event at all), scrolling, and the virtualizer mounting or unmounting the row in a
   * render nothing else observes. Only the first two used to be covered. Measuring after every
   * render covers all three, and `scheduleMeasure` collapses them to one reading per frame — fewer
   * than the synchronous measurement this replaces, which ran on every `timeupdate`.
   *
   * It cannot loop: an unchanged `setCurrentLineOffset` is a bail-out in React, so at most one extra
   * render follows a real change.
   */
  useEffect(() => {
    lineIndexRef.current = lineIndex
    insetsRef.current = insets
    isFollowingRef.current = isFollowing
    notingRef.current = selecting
    scheduleMeasure()
  })

  const [wasSelecting, setWasSelecting] = useState(selecting)
  if (wasSelecting !== selecting) {
    setWasSelecting(selecting)
    setIsFollowing(false)
  }

  const notingStage = noting?.stage ?? null
  const wasNoting = useRef(false)
  useEffect(() => {
    const ended = wasNoting.current && notingStage === null
    wasNoting.current = notingStage !== null
    if (notingStage === "write") return
    const before = scrollBeforeWriting.current
    scrollBeforeWriting.current = null
    if (before !== null && parentRef.current) parentRef.current.scrollTop = before
    if (ended) leaveFollowing()
  }, [notingStage])

  useEffect(() => {
    if (writingEnd === null) return
    if (scrollBeforeWriting.current === null && parentRef.current) {
      scrollBeforeWriting.current = parentRef.current.scrollTop
    }
    let frame = 0
    let tries = 0
    const place = () => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => {
        frame = requestAnimationFrame(() => {
          frame = 0
          const el = parentRef.current
          const bar = document.querySelector("[data-note-bar]")
          if (!el || !bar) return
          const row = el.querySelector(`[data-index="${writingEnd}"]`)
          if (!row) {
            if (tries++ > 2) return
            virtualizer.scrollToIndex(writingEnd, { align: "end" })
            place()
            return
          }
          const transport = document.querySelector("[data-transport]")
          const covered = Math.min(
            bar.getBoundingClientRect().top,
            transport?.getBoundingClientRect().top ?? Number.POSITIVE_INFINITY,
          )
          el.scrollTop = Math.ceil(el.scrollTop + row.getBoundingClientRect().bottom - covered)
        })
      })
    }
    place()
    const bar = document.querySelector("[data-note-bar]")
    const resized = new ResizeObserver(place)
    if (bar) resized.observe(bar)
    return () => {
      cancelAnimationFrame(frame)
      frame = 0
      resized.disconnect()
    }
  }, [writingEnd, keyboard.covered, virtualizer])

  useLayoutEffect(() => {
    const scroller = parentRef.current
    const host = measureHost.current
    if (!scroller || !host) return
    let live = true
    let width = -1
    let waitingForFonts = false

    const topRow = () => {
      const top = scroller.scrollTop
      const item = virtualizer.getVirtualItemForOffset(top + insetsRef.current.top)
      if (!item) return null
      return item.start < top + insetsRef.current.top && item.index + 1 < transcriptSegments.length
        ? { index: item.index + 1, gap: item.end - top }
        : { index: item.index, gap: item.start - top }
    }

    const remeasure = () => {
      if (!live) return
      if (!document.fonts.check(CAPTION_FONT)) {
        if (waitingForFonts) return
        waitingForFonts = true
        void document.fonts
          .load(CAPTION_FONT)
          .catch(() => [])
          .then(() => {
            waitingForFonts = false
            remeasure()
          })
        return
      }
      const anchor = isFollowingRef.current ? null : topRow()
      const heights = measureRowHeights(host, transcriptSegments, selecting)
      rowHeights.current = heights
      virtualizer.measure()
      const total = virtualizer.getTotalSize()
      if (isFollowingRef.current) {
        virtualizer.scrollToIndex(lineIndexRef.current ?? 0, { align: "center" })
      } else if (anchor) {
        const start = virtualizer.options.paddingStart + heights.slice(0, anchor.index).reduce((a, b) => a + b, 0)
        virtualizer.scrollToOffset(Math.min(start - anchor.gap, total - scroller.clientHeight))
        afterRelayout()
      }
    }

    let settle: ReturnType<typeof setTimeout> | undefined
    const observer = new ResizeObserver(([entry]) => {
      if (entry.contentRect.width === width) return
      const first = width < 0
      width = entry.contentRect.width
      clearTimeout(settle)
      if (first) remeasure()
      else settle = setTimeout(remeasure, RESIZE_SETTLE_MS)
    })
    observer.observe(scroller)
    return () => {
      live = false
      clearTimeout(settle)
      observer.disconnect()
    }
  }, [transcriptSegments, virtualizer, selecting])

  /*
   * Detached *and* the line is somewhere you cannot see. Scrolling back to it by hand hides the
   * prompt without re-attaching: the reader browsing near the current line has not asked for the
   * captions to start moving on their own again, and the button reappears by itself once playback
   * carries the line back off screen.
   */
  const showBackToCurrent = !isFollowing && currentLineOffset !== 0
  const pointsUp = currentLineOffset < 0
  const [arrowUp, setArrowUp] = useState(pointsUp)
  if (showBackToCurrent && arrowUp !== pointsUp) setArrowUp(pointsUp)

  const items = virtualizer.getVirtualItems()

  const groupAt = (index: number) => {
    if (selection && index >= selection.start && index <= selection.end) return "selection"
    return notes.owners[index] ?? null
  }

  const pressTint = (owner: string | null) => {
    if (selecting || owner === null) return
    if (noteCardId === owner) return closeNoteCard()
    if (drawerOpen) drawerActionsRef.current?.close()
    openNoteCard(owner)
  }

  return (
    // Outer element does not scroll; it only provides the positioning context for the floating
    // "back to current" button. The scroll container is the inner one.
    <div className="absolute inset-0 overflow-hidden">
      {/*
        tabIndex on the scroll container, not on the rows: the only focusable thing in a row is its
        drawer button, so without this the arrow-key handler above has nothing to receive events
        from until one of those has focus.
      */}
      <div
        className="chrome-scroller h-full scroll-pt-[calc(var(--chrome-top)+2rem)] scroll-pb-[calc(var(--chrome-bottom)+2rem)] overflow-y-auto focus-visible:outline-hidden"
        ref={parentRef}
        tabIndex={0}
      >
        <div
          style={{
            height: virtualizer.getTotalSize(),
            width: "100%",
            position: "relative",
          }}
        >
          <div ref={measureHost} aria-hidden inert className="invisible absolute inset-x-0 top-0" />
          <div
            style={{
              position: "absolute",
              top: 0,
              left: 0,
              width: "100%",
              transform: `translateY(${items[0]?.start ?? 0}px)`,
            }}
          >
            {items.map(virtualRow => {
              const segment = transcriptSegments[virtualRow.index]
              const isCurrent = lineIndex === virtualRow.index
              const saved = savedBySentence.get(segment.text)
              const savedSentence = saved?.whole ?? false
              const owner = notes.owners[virtualRow.index] ?? null
              const group = groupAt(virtualRow.index)
              const chosen = group === "selection"
              const noteStart = owner !== null && !selecting && notes.owners[virtualRow.index - 1] !== owner

              /*
               * The current line only. Every other row is already one flat colour, and sweeping a
               * line nobody is on would be motion with nothing behind it.
               *
               * Null whenever the sentence has no usable timings — no file yet, one of the few
               * sentences the alignment declined, or a length that disagrees with the words on
               * screen. The row then renders the plain text it always did, dimmed while the file is
               * still in flight so it never flashes fully lit before its first word.
               */
              const timed = isCurrent
                ? timedCaption(
                    segment.text,
                    wordOffsets[virtualRow.index],
                    // Measured against this sentence, here, so the row can never be lit from a
                    // reading taken against a different one.
                    (audioSeconds - transToSeconds(segment.startTime)) * 1000,
                  )
                : null

              const sentence = timed ? renderParts(timed) : segment.text
              const runs =
                !savedSentence && saved && saved.spans.length > 0
                  ? markSpans(timed ?? [{ text: segment.text, spoken: null }], saved.spans)
                  : null

              return (
                <div
                  key={virtualRow.key}
                  data-index={virtualRow.index}
                  ref={virtualizer.measureElement}
                  aria-current={isCurrent ? "true" : undefined}
                  className={clsx(ROW_CLASS, selecting && "cursor-pointer touch-manipulation select-none")}
                  onClick={selecting ? () => flow.tap(virtualRow.index) : undefined}
                >
                  <div
                    data-note-tint={owner !== null && !selecting ? "" : undefined}
                    className={clsx(
                      BLOCK_CLASS,
                      noteStart && "relative @container",
                      group !== null && "bg-accent/10",
                      group !== null && groupAt(virtualRow.index - 1) !== group && "rounded-t-card",
                      group !== null && groupAt(virtualRow.index + 1) !== group && "rounded-b-card",
                    )}
                    onClick={owner !== null && !selecting ? () => pressTint(owner) : undefined}
                  >
                    {noteStart && (
                      <span
                        aria-hidden="true"
                        className={clsx(
                          COLUMN_CLASS,
                          SENTENCE_CLASS,
                          "absolute top-0 left-0 mt-1 hidden h-lh items-center justify-center text-accent @5xl:flex",
                        )}
                      >
                        <BigWave className="size-5" />
                      </span>
                    )}
                    {selecting && (
                      <span
                        aria-hidden="true"
                        className={clsx(
                          COLUMN_CLASS,
                          SENTENCE_CLASS,
                          "mt-1 flex h-lh items-center justify-center",
                          chosen ? "text-accent" : "text-fg",
                        )}
                      >
                        {chosen ? <Check className="size-5" /> : owner === null ? <Plus className="size-5" /> : null}
                      </span>
                    )}
                    <div className={LINE_CLASS}>
                      <div
                        className={clsx(
                          SENTENCE_CLASS,
                          !(chosen && !isCurrent) && (!isCurrent || (wordsPending && !timed)) && "text-fg-muted",
                        )}
                      >
                        {/*
                         * The click target is this span and only this span — an inline box, so it
                         * hugs the glyphs across however many lines they wrap onto. Putting the
                         * handler on the block instead would make the centred whitespace beside a
                         * short sentence seek too, which is not "clicking on the sentence".
                         */}
                        <span className="cursor-pointer" onClick={e => handleSentenceClick(virtualRow.index, e)}>
                          {/*
                           * One span per word, and the whitespace stays as bare text between them —
                           * rejoining what is rendered has to reproduce index.csv byte for byte.
                           *
                           * The handler stays on the parent span. Per-word handlers would be one
                           * listener per word for a click that means the same thing wherever it lands
                           * — clicking a sentence seeks to the sentence, unchanged.
                           *
                           * Words that have not been spoken yet are dimmed rather than the spoken
                           * ones being brightened, so the sweep runs left to right through the line.
                           *
                           * Unspoken is stone-400 — the *same* grey as a non-current line, and that
                           * is the point. This was a lighter stone-300 so that a line still looked
                           * current before its first word, which meant splitting the one contrast
                           * step that already reads well (ΔL* 33 between the current line and its
                           * neighbours) into 15 + 18. Both halves came out weaker than the step they
                           * replaced, and the sweep was the one that suffered — reported as "you
                           * can't tell the spoken words from the rest".
                           *
                           * The cost is real and accepted: for a median 470ms after a line becomes
                           * current — index.csv's start times land on the seam ahead of the voice —
                           * nothing on screen is bright. Auto-follow parks the current line in the
                           * middle of the viewport, so position answers "which line" during that
                           * moment, and much of it is genuine pause between sentences anyway.
                           */}
                          {savedSentence ? (
                            <mark className={SAVED_MARK}>{sentence}</mark>
                          ) : runs ? (
                            runs.map((run, i) =>
                              run.marked ? (
                                <mark key={i} className={SAVED_MARK}>
                                  {renderParts(run.parts)}
                                </mark>
                              ) : (
                                <Fragment key={i}>{renderParts(run.parts)}</Fragment>
                              ),
                            )
                          ) : (
                            sentence
                          )}
                        </span>
                        <Button
                          variant="icon"
                          className={clsx(TAIL_CLASS, "hover:text-fg", isCurrent ? "text-fg-soft" : "text-fg-faint")}
                          aria-label={`Open the sentence “${labelExcerpt(segment.text)}”${saved ? ", saved" : ""}`}
                          aria-haspopup="dialog"
                          aria-expanded={drawerOpen && drawerLine === virtualRow.index}
                          data-sentence-drawer-trigger=""
                          data-line={virtualRow.index}
                          disabled={selecting}
                          onClick={event => {
                            event.stopPropagation()
                            if (drawerOpen && drawerLine === virtualRow.index) drawerActionsRef.current?.close()
                            else openDrawer(virtualRow.index)
                          }}
                        >
                          <MessageCircle className="size-4" aria-hidden="true"></MessageCircle>
                        </Button>
                      </div>
                    </div>
                    {selecting && <span className={COLUMN_CLASS}></span>}
                  </div>
                </div>
              )
            })}
          </div>
        </div>
      </div>

      <Button
        disabled={selecting && showBackToCurrent}
        inert={!showBackToCurrent}
        onClick={handleBackToCurrent}
        className={clsx(
          "absolute bottom-[calc(var(--chrome-bottom)+2rem)] left-1/2 z-float -translate-x-1/2 ",
          !showBackToCurrent && "pointer-events-none translate-y-2 opacity-0 motion-reduce:translate-y-0",
        )}
        style={{ transition: BACK_TO_CURRENT_TRANSITION }}
      >
        {/* The arrow points the way to the line, so it doubles as "scroll up" / "scroll down"
            for a reader who would rather get there by hand than jump. */}
        {arrowUp ? <ArrowUp className="size-4"></ArrowUp> : <ArrowDown className="size-4"></ArrowDown>}
        Back to current
      </Button>
    </div>
  )
}

export default PodcastRollingCaptions
