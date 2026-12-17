"use client"

import { useCallback, useEffect, useEffectEvent, useRef, useState } from "react"

import { type ScrollIntentEvent, initialScrollIntent, nextScrollIntent } from "@/lib/scroll-intent"

const KEY_STEP = 40
const DOWN_KEYS = new Set(["PageDown", "ArrowDown", "End"])
const UP_KEYS = new Set(["PageUp", "ArrowUp", "Home"])

const isTyping = (target: EventTarget | null) =>
  target instanceof HTMLElement &&
  (target.isContentEditable ||
    target.tagName === "INPUT" ||
    target.tagName === "TEXTAREA" ||
    target.tagName === "SELECT")

export const useHideOnScroll = (scroller: HTMLElement | null, revealWithin: number) => {
  const [shown, setShown] = useState<{ scroller: HTMLElement | null; hidden: boolean }>({
    scroller: null,
    hidden: false,
  })
  const state = useRef(initialScrollIntent())
  const readWithin = useEffectEvent(() => revealWithin)

  const reveal = useCallback(() => {
    state.current = { ...state.current, hidden: false, dir: 0, travelled: 0 }
    setShown(current => (current.hidden ? { ...current, hidden: false } : current))
  }, [])

  useEffect(() => {
    if (!scroller) return
    state.current = initialScrollIntent(scroller.scrollTop)

    const apply = (event: ScrollIntentEvent) => {
      state.current = nextScrollIntent(state.current, event, readWithin())
      const hidden = state.current.hidden
      setShown(current => (current.scroller === scroller && current.hidden === hidden ? current : { scroller, hidden }))
    }

    let touchY: number | null = null
    let draggingBar = false
    let lastTop = scroller.scrollTop

    const onWheel = (event: WheelEvent) => apply({ type: "intent", delta: event.deltaY })
    const onTouchStart = (event: TouchEvent) => {
      touchY = event.touches[0]?.clientY ?? null
    }
    const onTouchMove = (event: TouchEvent) => {
      const y = event.touches[0]?.clientY
      if (y === undefined || touchY === null) return
      apply({ type: "intent", delta: touchY - y })
      touchY = y
    }
    const onPointerDown = (event: PointerEvent) => {
      draggingBar = event.target === scroller && event.offsetX > scroller.clientWidth
    }
    const onPointerUp = () => {
      draggingBar = false
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || isTyping(event.target)) return
      const space = event.key === " "
      if (DOWN_KEYS.has(event.key) || (space && !event.shiftKey)) apply({ type: "intent", delta: KEY_STEP })
      else if (UP_KEYS.has(event.key) || (space && event.shiftKey)) apply({ type: "intent", delta: -KEY_STEP })
    }
    const onScroll = () => {
      const top = scroller.scrollTop
      if (draggingBar) apply({ type: "intent", delta: top - lastTop })
      lastTop = top
      apply({ type: "scroll", top })
    }

    scroller.addEventListener("wheel", onWheel, { passive: true })
    scroller.addEventListener("touchstart", onTouchStart, { passive: true })
    scroller.addEventListener("touchmove", onTouchMove, { passive: true })
    scroller.addEventListener("pointerdown", onPointerDown)
    scroller.addEventListener("scroll", onScroll, { passive: true })
    window.addEventListener("pointerup", onPointerUp)
    document.addEventListener("keydown", onKeyDown)
    return () => {
      scroller.removeEventListener("wheel", onWheel)
      scroller.removeEventListener("touchstart", onTouchStart)
      scroller.removeEventListener("touchmove", onTouchMove)
      scroller.removeEventListener("pointerdown", onPointerDown)
      scroller.removeEventListener("scroll", onScroll)
      window.removeEventListener("pointerup", onPointerUp)
      document.removeEventListener("keydown", onKeyDown)
    }
  }, [scroller])

  return { hidden: shown.scroller === scroller && scroller !== null && shown.hidden, reveal }
}
