"use client"

import { Dialog } from "@base-ui/react/dialog"
import { useDebouncedValue } from "@tanstack/react-pacer"
import clsx from "clsx"
import { CircleX, Search, X } from "lucide-react"
import { usePathname } from "next/navigation"

import {
  type CSSProperties,
  type MouseEvent,
  type TouchEvent,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react"

import { lazyPiece } from "@/components/Boundary/lazy-piece"
import { Button } from "@/components/ui/button"
import { DRAG_SCROLLS, useHoldPageDrag } from "@/hooks/use-hold-page-drag"
import { useMe, useMeAnswered } from "@/hooks/use-me"
import { type EpisodeListEntry, groupByChannel } from "@/lib/channels"
import { isMeaningQuery } from "@/lib/meaning-query"
import { outsideBoxes } from "@/lib/outside-boxes"
import { preloadCaptions, refreshIfRedeployed } from "@/lib/pagefind"
import { usePullView } from "@/lib/pull"
import { loadRecents } from "@/lib/recent-searches"
import { unitsQuery } from "@/lib/units-sync"
import { SEARCH_INPUT_ID, useSiteSearch } from "@/stores/site-search"
import { subscribeViewport } from "@/utils/visual-viewport"

import RecentSearches from "./RecentSearches"

const { Piece: Results, warm: warmResults } = lazyPiece(() => import("./Results"))

const SWIPE_CLOSE_PX = 64

const viewportBox = () => {
  const viewport = window.visualViewport
  return viewport ? `${viewport.offsetTop} ${viewport.height}` : `0 ${window.innerHeight}`
}

const useViewportVars = (): CSSProperties | undefined => {
  const box = useSyncExternalStore(subscribeViewport, viewportBox, () => "")
  if (!box) return undefined
  const [top, height] = box.split(" ")
  return { "--vv-top": `${top}px`, "--vv-height": `${height}px` } as CSSProperties
}

const SearchField = () => {
  const query = useSiteSearch(state => state.query)
  const setQuery = useSiteSearch(state => state.setQuery)
  const [draft, setDraft] = useState(query)
  const composing = useRef(false)
  const input = useRef<HTMLInputElement | null>(null)

  const clear = () => {
    setDraft("")
    setQuery("")
    input.current?.focus()
  }

  return (
    <div className="glass flex h-11 min-w-0 items-center gap-3 rounded-full px-4">
      <Search aria-hidden="true" className="size-5 shrink-0 text-fg"></Search>
      <input
        ref={input}
        id={SEARCH_INPUT_ID}
        type="search"
        enterKeyHint="search"
        autoComplete="off"
        autoCorrect="off"
        autoCapitalize="off"
        spellCheck={false}
        aria-label="Search episodes, channels and what you marked"
        placeholder="Search"
        value={draft}
        onChange={event => {
          setDraft(event.target.value)
          if (composing.current) return
          setQuery(event.target.value)
          if (!isMeaningQuery(event.target.value)) preloadCaptions(event.target.value)
        }}
        onCompositionStart={() => {
          composing.current = true
        }}
        onCompositionEnd={event => {
          composing.current = false
          setQuery(event.currentTarget.value)
        }}
        onKeyDown={event => {
          if (event.key === "Enter" && !event.nativeEvent.isComposing) event.currentTarget.blur()
        }}
        className="h-full min-w-0 flex-1 bg-transparent text-body text-fg outline-hidden placeholder:text-fg-faint [&::-webkit-search-cancel-button]:hidden"
      />
      {draft && (
        <Button
          variant="icon-muted"
          size="sm"
          aria-label="Clear search"
          onPointerDown={event => event.preventDefault()}
          onClick={clear}
          className="-mr-2 shrink-0"
        >
          <CircleX aria-hidden="true"></CircleX>
        </Button>
      )}
    </div>
  )
}

const visibleTrigger = () => {
  const trigger = useSiteSearch.getState().trigger
  if (trigger?.isConnected && trigger.offsetParent !== null) return trigger
  const other = [...document.querySelectorAll<HTMLElement>("[data-search-trigger]")].find(
    element => element.offsetParent !== null,
  )
  return other ?? true
}

const outsideContent = (event: MouseEvent<HTMLElement>) => {
  const target = event.target instanceof Element ? event.target : null
  if (!target || !event.currentTarget.contains(target)) return false
  if (target.closest("[data-search-bar], a, button")) return false
  if (!target.closest("[data-search-panel]")) return true
  const boxes = [...event.currentTarget.querySelectorAll("[data-search-content]")].map(box =>
    box.getBoundingClientRect(),
  )
  return outsideBoxes({ x: event.clientX, y: event.clientY }, boxes)
}

const SEARCH_DEBOUNCE_MS = 150

const SiteSearch = ({ list }: { list: EpisodeListEntry[] }) => {
  const pathname = usePathname()
  const open = useSiteSearch(state => state.open)
  const query = useSiteSearch(state => state.query)
  const close = useSiteSearch(state => state.close)
  const [settledQuery] = useDebouncedValue(query, { wait: SEARCH_DEBOUNCE_MS })
  const viewport = useViewportVars()
  const answered = useMeAnswered()
  const units = usePullView({ ...unitsQuery, enabled: open && answered })
  const me = useMe()
  const sub = me.status === "signed-in" ? me.me.sub : null
  const channels = useMemo(() => groupByChannel(list), [list])
  const names = useMemo(() => new Map(list.map(entry => [entry.slug, entry.name])), [list])
  const scroller = useRef<HTMLDivElement | null>(null)
  const popup = useRef<HTMLDivElement | null>(null)
  const [dragLayers] = useState(() => [popup])
  useHoldPageDrag(open, dragLayers)

  useEffect(() => {
    useSiteSearch.getState().close()
  }, [pathname])

  useEffect(() => () => useSiteSearch.getState().close(), [])

  useEffect(() => {
    if (!open) return
    warmResults()
    loadRecents()
    refreshIfRedeployed()
  }, [open])

  const swipe = useRef<{ y: number; target: Element | null } | null>(null)

  const scrolledAbove = (target: Element | null) => {
    for (let element = target; element && element !== scroller.current?.parentElement; element = element.parentElement)
      if (element.scrollTop > 0) return true
    return false
  }

  const startSwipe = (event: TouchEvent) => {
    const target = event.target instanceof Element ? event.target : null
    swipe.current = scrolledAbove(target) ? null : { y: event.touches[0]?.clientY ?? 0, target }
  }

  const moveSwipe = (event: TouchEvent) => {
    const start = swipe.current
    const y = event.touches[0]?.clientY
    if (!start || y === undefined) return
    if (scrolledAbove(start.target)) swipe.current = null
    else if (y - start.y > SWIPE_CLOSE_PX) {
      swipe.current = null
      close()
    }
  }

  const pressedOutside = useRef(false)

  const searching = query.trim() !== ""

  return (
    <Dialog.Root
      open={open}
      onOpenChange={next => {
        if (!next) close()
      }}
    >
      <Dialog.Portal>
        <Dialog.Popup
          ref={popup}
          initialFocus={false}
          finalFocus={visibleTrigger}
          style={viewport}
          onTouchStart={startSwipe}
          onTouchMove={moveSwipe}
          onPointerDown={event => {
            pressedOutside.current = !event.currentTarget.querySelector("[data-popup-open]") && outsideContent(event)
          }}
          onClick={event => {
            if (pressedOutside.current && outsideContent(event)) close()
          }}
          data-site-search=""
          className="@container fixed inset-0 z-modal bg-page outline-hidden tablet:[--search-edge:max(1.5rem,(100cqw_-_75rem)_/_2)] md:[--search-edge:max(2rem,(100cqw_-_75rem)_/_2)] transition-opacity duration-200 data-ending-style:opacity-0 data-starting-style:opacity-0 motion-reduce:transition-none wide:mentor-open:right-(--mentor-w)"
        >
          <Dialog.Title className="sr-only">Search</Dialog.Title>

          <div
            data-search-bar=""
            className="absolute max-tablet:right-17 max-tablet:left-4 max-tablet:top-[calc(var(--vv-top,0px)+0.375rem)] tablet:top-1.5 tablet:left-1/2 tablet:w-[min(41.25rem,calc(100%-11rem))] tablet:-translate-x-1/2"
          >
            <SearchField></SearchField>
          </div>

          <Button
            render={<Dialog.Close />}
            variant="glass"
            aria-label="Close search"
            className="absolute max-tablet:top-[calc(var(--vv-top,0px)+0.375rem)] max-tablet:right-4 tablet:top-1.5 tablet:right-[calc(1.5rem+var(--chrome-gutter,0px))] md:right-[calc(2rem+var(--chrome-gutter,0px))]"
          >
            <X aria-hidden="true"></X>
          </Button>

          <div
            data-search-panel=""
            className={clsx(
              "absolute",
              "max-tablet:inset-x-3 max-tablet:top-[calc(var(--vv-top,0px)+4rem)] max-tablet:h-[calc(var(--vv-height,100dvh)-4rem)]",
              "tablet:inset-x-6 tablet:top-20 tablet:h-[calc(var(--vv-height,100dvh)-5rem)] md:inset-x-8",
            )}
          >
            <div className="mx-auto h-full max-w-page">
              {searching ? (
                <Results
                  query={query}
                  settledQuery={settledQuery}
                  list={list}
                  allChannels={channels}
                  names={names}
                  units={units}
                  sub={sub}
                  outerRef={scroller}
                  onPick={close}
                  message="Results couldn’t be shown."
                  className="h-full"
                ></Results>
              ) : (
                <div
                  ref={scroller}
                  {...{ [DRAG_SCROLLS]: "" }}
                  className="h-full overflow-y-auto overscroll-contain max-tablet:pb-[max(1rem,env(safe-area-inset-bottom))] tablet:-mx-(--search-edge) tablet:px-(--search-edge)"
                >
                  <div className="mx-auto w-full max-w-165">
                    <RecentSearches
                      list={list}
                      channels={channels}
                      units={units}
                      sub={sub}
                      onPick={close}
                    ></RecentSearches>
                  </div>
                </div>
              )}
            </div>
          </div>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

export default SiteSearch
