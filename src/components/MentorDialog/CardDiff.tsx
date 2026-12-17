"use client"

import clsx from "clsx"

import { type ReactNode, useCallback, useLayoutEffect, useRef, useState } from "react"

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

export const AutoHeight = ({
  children,
  className,
  contentKey,
}: {
  children: ReactNode
  className?: string
  contentKey: string
}) => {
  const [size, setSize] = useState<{ height: number | "auto"; animate: boolean }>({ height: "auto", animate: false })
  const latestKey = useRef(contentKey)
  const measuredKey = useRef(contentKey)
  useLayoutEffect(() => {
    latestKey.current = contentKey
  }, [contentKey])
  const measure = useCallback((node: HTMLDivElement | null) => {
    if (!node) return
    const observer = new ResizeObserver(([entry]) => {
      const height = entry.borderBoxSize[0]?.blockSize ?? node.offsetHeight
      const changed = latestKey.current !== measuredKey.current
      measuredKey.current = latestKey.current
      setSize(height === 0 ? { height: "auto", animate: false } : { height, animate: changed })
    })
    observer.observe(node)
    return () => observer.disconnect()
  }, [])
  return (
    <div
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
