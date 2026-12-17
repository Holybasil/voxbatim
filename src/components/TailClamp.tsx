"use client"

import clsx from "clsx"

import { type ReactNode, useLayoutEffect, useRef, useState } from "react"

import { clampedText, largestFitting, wordPieces } from "@/lib/tail-clamp"

const TailClamp = ({
  text,
  lines,
  tail,
  className,
}: {
  text: string
  lines: number
  tail: ReactNode
  className?: string
}) => {
  const [shown, setShown] = useState(text)
  const boxRef = useRef<HTMLSpanElement>(null)
  const mirrorRef = useRef<HTMLSpanElement>(null)
  const mirrorTextRef = useRef<HTMLSpanElement>(null)

  useLayoutEffect(() => {
    const box = boxRef.current
    const mirror = mirrorRef.current
    const mirrorText = mirrorTextRef.current
    if (!box || !mirror || !mirrorText) return
    const words = wordPieces(text)
    const measure = () => {
      const lineHeight = parseFloat(getComputedStyle(mirror).lineHeight)
      if (!Number.isFinite(lineHeight)) return
      const limit = lineHeight * lines + 1
      const fits = (count: number) => {
        mirrorText.textContent = clampedText(words, count)
        return mirror.offsetHeight <= limit
      }
      setShown(clampedText(words, largestFitting(words.length, fits)))
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(box)
    let live = true
    void document.fonts.ready.then(() => {
      if (live) measure()
    })
    return () => {
      live = false
      observer.disconnect()
    }
  }, [text, lines])

  return (
    <span ref={boxRef} className="relative block min-w-0">
      <span className={clsx("block", className)}>
        {shown}
        {tail}
      </span>
      <span
        ref={mirrorRef}
        aria-hidden="true"
        className={clsx("pointer-events-none invisible absolute inset-x-0 top-0 block", className)}
      >
        <span ref={mirrorTextRef}></span>
        {tail}
      </span>
    </span>
  )
}

export default TailClamp
