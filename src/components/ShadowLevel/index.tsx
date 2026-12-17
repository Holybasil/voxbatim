"use client"

import clsx from "clsx"

import { useEffect, useRef } from "react"

const BARS = [
  { x: 2, half: 1.5, band: 0 },
  { x: 6, half: 5.5, band: 2 },
  { x: 10, half: 9, band: 4 },
  { x: 14, half: 3.5, band: 3 },
  { x: 18, half: 6.5, band: 1 },
  { x: 22, half: 1.5, band: 5 },
]
const QUIET_HALF = 0.5
const FIRST_BIN = 2
const BINS_PER_BAND = 4

const ShadowLevel = ({ analyser, className }: { analyser: AnalyserNode | null; className?: string }) => {
  const lines = useRef<(SVGLineElement | null)[]>([])

  useEffect(() => {
    if (!analyser) return
    const bins = new Uint8Array(analyser.frequencyBinCount)
    let frame = 0
    const draw = () => {
      analyser.getByteFrequencyData(bins)
      BARS.forEach((bar, i) => {
        let sum = 0
        for (let k = 0; k < BINS_PER_BAND; k++) sum += bins[FIRST_BIN + bar.band * BINS_PER_BAND + k] ?? 0
        const level = Math.min(1, (sum / BINS_PER_BAND / 255) * 1.6)
        const half = QUIET_HALF + (bar.half * 1.2 - QUIET_HALF) * level
        const line = lines.current[i]
        line?.setAttribute("y1", String(12 - half))
        line?.setAttribute("y2", String(12 + half))
      })
      frame = requestAnimationFrame(draw)
    }
    frame = requestAnimationFrame(draw)
    return () => {
      cancelAnimationFrame(frame)
      frame = 0
    }
  }, [analyser])

  return (
    <div className={clsx("flex shrink-0 items-center", className ?? "h-(--text-caption--line-height)")}>
      <span
        className="inline-flex size-9 shrink-0 items-center justify-center text-fg"
        role="img"
        aria-label="Recording"
      >
        <svg
          className="size-5"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth={1.5}
          strokeLinecap="round"
        >
          {BARS.map((bar, i) => (
            <line
              key={bar.x}
              ref={element => {
                lines.current[i] = element
              }}
              x1={bar.x}
              x2={bar.x}
              y1={12 - QUIET_HALF}
              y2={12 + QUIET_HALF}
            ></line>
          ))}
        </svg>
      </span>
    </div>
  )
}

export default ShadowLevel
