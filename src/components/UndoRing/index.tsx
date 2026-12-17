"use client"

import { Undo2 } from "lucide-react"

import { useEffect, useRef } from "react"

export const UNDO_REMOVAL_MS = 5000

const RADIUS = 10
const CIRCUMFERENCE = 2 * Math.PI * RADIUS

const UndoRing = ({ startedAt }: { startedAt: number }) => {
  const arc = useRef<SVGCircleElement | null>(null)

  useEffect(() => {
    const node = arc.current
    if (!node) return
    const running = node.animate([{ strokeDashoffset: 0 }, { strokeDashoffset: CIRCUMFERENCE }], {
      duration: UNDO_REMOVAL_MS,
      delay: startedAt - Date.now(),
      fill: "forwards",
    })
    return () => running.cancel()
  }, [startedAt])

  return (
    <span className="relative flex size-5 items-center justify-center">
      <svg viewBox="0 0 24 24" className="absolute inset-0 size-5 -rotate-90" aria-hidden="true">
        <circle cx="12" cy="12" r={RADIUS} fill="none" strokeWidth="2" className="stroke-fg/15"></circle>
        <circle
          ref={arc}
          cx="12"
          cy="12"
          r={RADIUS}
          fill="none"
          strokeWidth="2"
          strokeLinecap="round"
          strokeDasharray={CIRCUMFERENCE}
          className="stroke-danger"
        ></circle>
      </svg>
      <Undo2 className="size-3" aria-hidden="true"></Undo2>
    </span>
  )
}

export default UndoRing
