"use client"

import { type RefObject, useEffect } from "react"

import { scrollsToward } from "@/lib/drag-hold"

export const DRAG_SCROLLS = "data-drag-scrolls"

const scrollBoxOf = (target: Element) => {
  let box = target.closest<HTMLElement>(`[${DRAG_SCROLLS}]`)
  while (box && getComputedStyle(box).display === "contents") {
    box = box.parentElement?.closest<HTMLElement>(`[${DRAG_SCROLLS}]`) ?? null
  }
  return box
}

export const useHoldPageDrag = (active: boolean, layers: readonly RefObject<HTMLElement | null>[]) => {
  useEffect(() => {
    if (!active) return
    let lastY = 0
    const onTouchStart = (event: TouchEvent) => {
      lastY = event.touches[0]?.clientY ?? 0
    }
    const onTouchMove = (event: TouchEvent) => {
      const touch = event.touches[0]
      const target = event.target
      if (!touch || event.touches.length > 1 || !(target instanceof Element)) return
      if (!layers.some(layer => layer.current?.contains(target))) return
      const dy = touch.clientY - lastY
      lastY = touch.clientY
      if (event.cancelable && !scrollsToward(scrollBoxOf(target), dy)) {
        event.preventDefault()
      }
    }
    document.addEventListener("touchstart", onTouchStart, { capture: true, passive: true })
    document.addEventListener("touchmove", onTouchMove, { capture: true, passive: false })
    return () => {
      document.removeEventListener("touchstart", onTouchStart, { capture: true })
      document.removeEventListener("touchmove", onTouchMove, { capture: true })
    }
  }, [active, layers])
}
