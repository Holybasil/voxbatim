"use client"

import { useCallback, useEffect, useEffectEvent, useRef, useState } from "react"

import { type ScrollIntentEvent, initialScrollIntent, nextScrollIntent } from "@/lib/scroll-intent"
import { listenScrollIntent } from "@/lib/scroll-intent-events"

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

    const stopIntent = listenScrollIntent(scroller, delta => apply({ type: "intent", delta }))
    const onScroll = () => apply({ type: "scroll", top: scroller.scrollTop })
    scroller.addEventListener("scroll", onScroll, { passive: true })
    return () => {
      stopIntent()
      scroller.removeEventListener("scroll", onScroll)
    }
  }, [scroller])

  return { hidden: shown.scroller === scroller && scroller !== null && shown.hidden, reveal }
}
