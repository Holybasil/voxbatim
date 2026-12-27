"use client"

import { type ReactNode, useLayoutEffect, useRef } from "react"

import { type PlacedLanes, intoLanes, placedLanes } from "@/lib/related-expressions"

interface FoldLanesProps<Kind extends string> {
  present: Kind[]
  sizes: readonly number[]
  shape: string
  wide: boolean
  placed: PlacedLanes<Kind> | undefined
  onPlace: (placed: PlacedLanes<Kind>) => void
  children: (kind: Kind) => ReactNode
}

const FoldLanes = <Kind extends string>({
  present,
  sizes,
  shape,
  wide,
  placed,
  onPlace,
  children,
}: FoldLanesProps<Kind>) => {
  const row = useRef<HTMLDivElement>(null)
  const stored = placed?.shape === shape

  useLayoutEffect(() => {
    const box = row.current
    if (!wide || !box || stored) return
    const cards = [...box.querySelectorAll<HTMLElement>("[data-relation]")]
    const heights = present.map(kind => cards.find(card => card.dataset.relation === kind)!.offsetHeight)
    onPlace({ shape, lanes: intoLanes(present, heights, parseFloat(getComputedStyle(box).columnGap) || 0) })
  }, [wide, present, shape, stored, onPlace])

  return (
    <div ref={row} className="flex items-start gap-3">
      {placedLanes(present, sizes, shape, wide, placed).map((lane, index) => (
        <div key={index} className="flex min-w-0 flex-1 flex-col gap-3">
          {lane.map(children)}
        </div>
      ))}
    </div>
  )
}

export default FoldLanes
