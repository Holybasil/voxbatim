"use client"

import { useVirtualizer } from "@tanstack/react-virtual"
import clsx from "clsx"

import { type ReactNode, useCallback, useEffect, useState } from "react"

import type { SavedGroup } from "@/lib/saved-groups"

const ROW_ESTIMATE = 220
const GAP = 16
const REMEASURE_MS = 120
export const BREATHE_MS = 2000

export const groupHolds = (group: SavedGroup, unitId: string) =>
  group.lead.id === unitId || group.sentence?.id === unitId || group.expressions.some(unit => unit.id === unitId)

interface SavedRowsProps {
  groups: readonly SavedGroup[]
  renderRow: (group: SavedGroup) => ReactNode
  target?: string | null
  onLanded?: () => void
}

const SavedRows = ({ groups, renderRow, target = null, onLanded }: SavedRowsProps) => {
  const [scroller, setScroller] = useState<HTMLElement | null>(null)
  const [scrollMargin, setScrollMargin] = useState(0)

  // eslint-disable-next-line react-hooks/incompatible-library
  const virtualizer = useVirtualizer({
    count: groups.length,
    getScrollElement: () => scroller,
    estimateSize: () => ROW_ESTIMATE,
    getItemKey: index => groups[index].key,
    scrollMargin,
    gap: GAP,
    overscan: 4,
  })

  const listRef = useCallback((element: HTMLUListElement | null) => {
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

  const targetIndex = target === null ? -1 : groups.findIndex(group => groupHolds(group, target))
  const targetKey = targetIndex === -1 ? null : groups[targetIndex].key
  const placed = scroller !== null && scrollMargin > 0

  useEffect(() => {
    if (targetIndex === -1 || !placed) return
    virtualizer.scrollToIndex(targetIndex, { align: "center" })
    const again = window.setTimeout(() => virtualizer.scrollToIndex(targetIndex, { align: "center" }), REMEASURE_MS)
    const done = window.setTimeout(() => onLanded?.(), BREATHE_MS + REMEASURE_MS)
    return () => {
      window.clearTimeout(again)
      window.clearTimeout(done)
    }
  }, [targetIndex, placed, virtualizer, onLanded])

  return (
    <ul ref={listRef} className="relative" style={{ height: virtualizer.getTotalSize() }}>
      {virtualizer.getVirtualItems().map(item => (
        <li
          key={item.key}
          data-index={item.index}
          ref={virtualizer.measureElement}
          className="absolute left-0 top-0 w-full"
          style={{ transform: `translateY(${item.start - scrollMargin}px)` }}
        >
          <div
            className={clsx(
              "rounded-card",
              item.key === targetKey && "animate-ring-breathe motion-reduce:animate-none motion-reduce:shadow-ring-on",
            )}
          >
            {renderRow(groups[item.index])}
          </div>
        </li>
      ))}
    </ul>
  )
}

export default SavedRows
