"use client"

import { type FocusEvent, type RefObject, useEffect, useState } from "react"

import { useKeyboardInset } from "@/hooks/use-keyboard-inset"
import { useMediaQuery } from "@/hooks/use-media-query"

const WIDE_QUERY = "(min-width: 68.75rem)"
const FLOATING_GAP = "0.75rem"

const usePagePinned = (active: boolean) => {
  useEffect(() => {
    if (!active) return
    const viewport = window.visualViewport
    const pin = () => {
      if (viewport && viewport.scale !== 1) return
      if (window.scrollY === 0 && window.scrollX === 0 && (viewport?.offsetTop ?? 0) <= 0) return
      window.scrollTo({ top: 0, left: 0, behavior: "instant" })
    }
    pin()
    window.addEventListener("scroll", pin, { passive: true })
    viewport?.addEventListener("scroll", pin)
    viewport?.addEventListener("resize", pin)
    return () => {
      window.removeEventListener("scroll", pin)
      viewport?.removeEventListener("scroll", pin)
      viewport?.removeEventListener("resize", pin)
    }
  }, [active])
}

const isTextField = (target: EventTarget) => target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement

export const usePanelKeyboardUp = () => {
  const [ownsKeyboard, setOwnsKeyboard] = useState(false)
  const keyboardUp = useKeyboardInset(true).covered > 0
  useEffect(() => {
    const onFocusIn = (event: globalThis.FocusEvent) => {
      const field = event.target
      if (field instanceof Element && isTextField(field)) setOwnsKeyboard(field.closest("[data-mentor-panel]") !== null)
    }
    document.addEventListener("focusin", onFocusIn)
    return () => document.removeEventListener("focusin", onFocusIn)
  }, [])
  return ownsKeyboard && keyboardUp
}

export const usePanelAboveKeyboard = () => {
  const [typing, setTyping] = useState(false)
  const keyboard = useKeyboardInset(typing)
  const wide = useMediaQuery(WIDE_QUERY, false)
  usePagePinned(typing)
  return {
    onFocus: (event: FocusEvent<HTMLElement>) =>
      setTyping(isTextField(event.target) && event.currentTarget.contains(event.target)),
    onBlur: () => setTyping(false),
    style:
      keyboard.covered > 0
        ? { bottom: wide ? keyboard.covered : `calc(${keyboard.covered}px + ${FLOATING_GAP})` }
        : undefined,
  }
}

export const useStayAtBottom = (scroller: RefObject<HTMLElement | null>) => {
  useEffect(() => {
    const node = scroller.current
    if (!node) return
    let atBottom = true
    let height = node.clientHeight
    const onScroll = () => {
      atBottom = node.scrollHeight - node.scrollTop - node.clientHeight <= 1
    }
    const observer = new ResizeObserver(() => {
      if (node.clientHeight < height && atBottom) node.scrollTop = node.scrollHeight
      height = node.clientHeight
    })
    onScroll()
    node.addEventListener("scroll", onScroll, { passive: true })
    observer.observe(node)
    return () => {
      node.removeEventListener("scroll", onScroll)
      observer.disconnect()
    }
  }, [scroller])
}
