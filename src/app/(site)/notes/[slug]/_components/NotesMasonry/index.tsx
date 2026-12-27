"use client"

import { type Range, useVirtualizer } from "@tanstack/react-virtual"

import { type ReactNode, useCallback, useState } from "react"

import { useMediaQuery } from "@/hooks/use-media-query"

const GAP = 16
const CARD_ESTIMATE = 240
const INITIAL_RECT = { width: 0, height: 1 }

const everyIndex = (range: Range) => Array.from({ length: range.count }, (_, index) => index)

const NotesMasonry = <Item,>({
  items,
  keyOf,
  renderItem,
}: {
  items: readonly Item[]
  keyOf: (item: Item) => string
  renderItem: (item: Item) => ReactNode
}) => {
  const wide = useMediaQuery("(min-width: 48rem)", true)
  const lanes = wide ? 2 : 1
  const [scroller, setScroller] = useState<HTMLElement | null>(null)
  const [scrollMargin, setScrollMargin] = useState(0)

  // eslint-disable-next-line react-hooks/incompatible-library
  const virtualizer = useVirtualizer({
    count: items.length,
    getScrollElement: () => scroller,
    estimateSize: () => CARD_ESTIMATE,
    getItemKey: index => keyOf(items[index]),
    rangeExtractor: everyIndex,
    initialRect: INITIAL_RECT,
    scrollMargin,
    gap: GAP,
    lanes,
    laneAssignmentMode: "measured",
  })

  const listRef = useCallback((element: HTMLDivElement | null) => {
    const main = element?.closest("main") ?? null
    setScroller(main)
    if (!element || !main) return
    const measure = () =>
      setScrollMargin(element.getBoundingClientRect().top - main.getBoundingClientRect().top + main.scrollTop)
    const observer = new ResizeObserver(measure)
    observer.observe(element.parentElement ?? main)
    observer.observe(main)
    measure()
    return () => observer.disconnect()
  }, [])

  return (
    <div ref={listRef} className="relative" style={{ height: virtualizer.getTotalSize() }}>
      {virtualizer.getVirtualItems().map(entry => (
        <div
          key={entry.key}
          data-index={entry.index}
          ref={virtualizer.measureElement}
          className="absolute top-0"
          style={{
            left: entry.lane === 0 ? 0 : `calc(50% + ${GAP / 2}px)`,
            width: lanes === 1 ? "100%" : `calc(50% - ${GAP / 2}px)`,
            transform: `translateY(${entry.start - scrollMargin}px)`,
          }}
        >
          {renderItem(items[entry.index])}
        </div>
      ))}
    </div>
  )
}

export default NotesMasonry
