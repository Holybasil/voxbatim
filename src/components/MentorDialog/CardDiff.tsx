"use client"

import clsx from "clsx"
import { useReducedMotion } from "motion/react"

import { type ReactNode, type TransitionEvent, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react"

import { type DiffKind, diffText } from "@/lib/text-diff"

export const DiffText = ({ from, to, fading }: { from: string; to: string; fading: DiffKind | null }) =>
  diffText(from, to).map((part, index) => {
    const key = `${index}-${part.kind}-${part.text}`
    if (part.kind === "same") return <span key={key}>{part.text}</span>
    const leaving = fading === part.kind
    const Mark = part.kind === "removed" ? "del" : "ins"
    return (
      <Mark
        key={key}
        className={clsx(
          part.kind === "removed"
            ? "rounded-mark bg-danger/20 text-fg-soft decoration-danger/70"
            : "rounded-mark bg-success/20 text-fg no-underline",
          leaving
            ? "opacity-0 transition-opacity duration-120 ease-[ease-out] motion-reduce:transition-none"
            : "animate-diff-in motion-reduce:animate-none",
        )}
      >
        <span className="sr-only">{part.kind === "removed" ? "removed: " : "added: "}</span>
        {part.text}
      </Mark>
    )
  })

const SETTLE_FALLBACK_MS = 350

export const AutoHeight = ({
  children,
  className,
  contentKey,
  onSettled,
}: {
  children: ReactNode
  className?: string
  contentKey: string
  onSettled?: () => void
}) => {
  const [size, setSize] = useState<{ height: number | "auto"; animate: boolean }>({ height: "auto", animate: false })
  const latestKey = useRef(contentKey)
  const measuredKey = useRef(contentKey)
  const settledKey = useRef<string | null>(null)
  const latestOnSettled = useRef(onSettled)
  const outer = useRef<HTMLDivElement | null>(null)
  const reduce = useReducedMotion()
  const reduced = useRef(reduce)
  useLayoutEffect(() => {
    if (latestKey.current !== contentKey) settledKey.current = null
    latestKey.current = contentKey
    latestOnSettled.current = onSettled
    reduced.current = reduce
  })
  const settle = useCallback(() => {
    if (settledKey.current === latestKey.current) return
    settledKey.current = latestKey.current
    latestOnSettled.current?.()
  }, [])
  useEffect(() => {
    const timer = setTimeout(settle, SETTLE_FALLBACK_MS)
    return () => clearTimeout(timer)
  }, [contentKey, settle])
  const measure = useCallback(
    (node: HTMLDivElement | null) => {
      if (!node) return
      let frame = 0
      const observer = new ResizeObserver(([entry]) => {
        const height = entry.borderBoxSize[0]?.blockSize ?? node.offsetHeight
        const changed = latestKey.current !== measuredKey.current
        measuredKey.current = latestKey.current
        const still = !changed || outer.current?.offsetHeight === Math.round(height) || reduced.current === true
        setSize(height === 0 ? { height: "auto", animate: false } : { height, animate: changed })
        if (!still) return
        cancelAnimationFrame(frame)
        frame = requestAnimationFrame(settle)
      })
      observer.observe(node)
      return () => {
        cancelAnimationFrame(frame)
        observer.disconnect()
      }
    },
    [settle],
  )
  const ended = (event: TransitionEvent<HTMLDivElement>) => {
    if (event.target === event.currentTarget && event.propertyName === "height") settle()
  }
  return (
    <div
      ref={outer}
      onTransitionEnd={ended}
      onTransitionCancel={ended}
      className={clsx(
        className,
        size.animate && "transition-[height] duration-300 ease-spring motion-reduce:transition-none",
      )}
      style={{ overflow: "hidden", height: size.height }}
    >
      <div ref={measure}>{children}</div>
    </div>
  )
}
