"use client"

import { useEffect, useRef } from "react"

export const TABLET_UP = "(min-width: 46.5rem)"

const inView = (element: HTMLElement) => {
  const rect = element.getBoundingClientRect()
  let top = 0
  let bottom = window.innerHeight
  for (let parent = element.parentElement; parent; parent = parent.parentElement) {
    if (getComputedStyle(parent).overflowY === "visible") continue
    const clip = parent.getBoundingClientRect()
    top = Math.max(top, clip.top)
    bottom = Math.min(bottom, clip.bottom)
  }
  return rect.top < bottom && rect.bottom > top
}

export const useLoadMore = ({
  active,
  busy,
  load,
  tabletOnly = false,
}: {
  active: boolean
  busy: boolean
  load: () => void
  tabletOnly?: boolean
}) => {
  const sentinel = useRef<HTMLDivElement | null>(null)
  const latest = useRef({ active, busy, load, tabletOnly })

  useEffect(() => {
    latest.current = { active, busy, load, tabletOnly }
  })

  useEffect(() => {
    const element = sentinel.current
    if (!element || !active) return
    const observer = new IntersectionObserver(([entry]) => {
      const { active, busy, load, tabletOnly } = latest.current
      if (!entry.isIntersecting || !active || busy) return
      if (tabletOnly && !window.matchMedia(TABLET_UP).matches) return
      const height = entry.rootBounds?.height ?? window.innerHeight
      const top = entry.boundingClientRect.top - (entry.rootBounds?.top ?? 0)
      if (top > height / 2) load()
    })
    observer.observe(element)
    return () => observer.disconnect()
  }, [active])

  useEffect(() => {
    if (busy || !active) return
    const frame = requestAnimationFrame(() => {
      const element = sentinel.current
      const { active, busy, load, tabletOnly } = latest.current
      if (!element || !active || busy) return
      if (tabletOnly && !window.matchMedia(TABLET_UP).matches) return
      if (inView(element)) load()
    })
    return () => cancelAnimationFrame(frame)
  }, [busy, active])

  return sentinel
}
