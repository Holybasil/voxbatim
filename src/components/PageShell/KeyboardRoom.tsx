"use client"

import { useEffect, useRef } from "react"

import { typesWithoutTapping } from "@/hooks/use-send-tap"
import { createTapFocus } from "@/hooks/use-tap-focus-in-place"
import { type RoomEvent, idleRoom, keyboardHeight, revealShift, roomHeight, stepRoom } from "@/lib/keyboard-room"

const PROVISIONAL_MS = 600
const DRAG_PX = 10
const NOT_TYPED = new Set([
  "button",
  "checkbox",
  "color",
  "file",
  "hidden",
  "image",
  "radio",
  "range",
  "reset",
  "submit",
])

const isTextField = (node: EventTarget | null): node is HTMLInputElement | HTMLTextAreaElement =>
  node instanceof HTMLTextAreaElement || (node instanceof HTMLInputElement && !NOT_TYPED.has(node.type))

const KeyboardRoom = () => {
  const room = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const block = room.current
    const scroller = block?.parentElement
    const viewport = window.visualViewport
    if (!block || !scroller || !viewport || typesWithoutTapping()) return

    let state = idleRoom
    let timer = 0
    let touchFrom: { x: number; y: number } | null = null
    const tap = createTapFocus()

    const send = (event: RoomEvent) => {
      const wasOpen = state.segment !== null
      const next = stepRoom(state, event)
      state = next.state
      block.style.height = `${roomHeight(state, document.documentElement.clientHeight)}px`
      if (next.restoreTo !== null) scroller.scrollTop = next.restoreTo
      if (!state.segment) {
        window.clearTimeout(timer)
        timer = 0
      } else if (!wasOpen) {
        timer = window.setTimeout(() => {
          timer = 0
          send({ type: "expire" })
        }, PROVISIONAL_MS)
      }
    }

    const reveal = () => {
      const active = document.activeElement
      if (!state.segment || state.keyboard === 0 || !isTextField(active) || !scroller.contains(active)) return
      const top = viewport.offsetTop + (parseFloat(getComputedStyle(scroller).scrollPaddingTop) || 0)
      const shift = revealShift(active.getBoundingClientRect(), {
        top,
        bottom: viewport.offsetTop + viewport.height,
      })
      if (shift > 0) scroller.scrollTop += shift
    }
    let revealFrame = 0
    const revealNextFrame = () => {
      cancelAnimationFrame(revealFrame)
      revealFrame = requestAnimationFrame(() => {
        revealFrame = 0
        reveal()
      })
    }

    const onTouchStart = (event: TouchEvent) => {
      const touch = event.touches[0]
      touchFrom = event.touches.length === 1 && touch ? { x: touch.clientX, y: touch.clientY } : null
      if (isTextField(event.target)) tap.touchStart(event.touches.length, touch)
      send({ type: "press", top: scroller.scrollTop })
    }
    const onTouchEnd = (event: TouchEvent) => {
      if (isTextField(event.target)) tap.touchEnd(event.target, event.changedTouches[0], () => event.preventDefault())
    }
    const onTouchCancel = () => tap.touchCancel()
    const onMouseDown = (event: MouseEvent) => {
      if (isTextField(event.target)) tap.mouseDown(event.target)
    }
    const onTouchMove = (event: TouchEvent) => {
      const touch = event.touches[0]
      tap.touchMove(touch)
      if (!touch || !touchFrom) return
      if (Math.abs(touch.clientX - touchFrom.x) <= DRAG_PX && Math.abs(touch.clientY - touchFrom.y) <= DRAG_PX) return
      touchFrom = null
      send({ type: "userScroll" })
    }
    const onWheel = () => send({ type: "userScroll" })
    const onFocusIn = (event: FocusEvent) => {
      if (!isTextField(event.target)) return
      send({ type: "focusIn", top: scroller.scrollTop })
      if (state.keyboard > 0) revealNextFrame()
    }
    const onFocusOut = (event: FocusEvent) => {
      if (!isTextField(event.target)) return
      const to = event.relatedTarget
      send({ type: "focusOut", inside: isTextField(to) && scroller.contains(to) })
    }
    const onResize = () => {
      const active = document.activeElement
      send({
        type: "keyboard",
        height: keyboardHeight(document.documentElement.clientHeight, viewport.height, viewport.scale),
        top: scroller.scrollTop,
        focusInside: isTextField(active) && scroller.contains(active),
      })
      revealNextFrame()
    }

    scroller.addEventListener("touchstart", onTouchStart, { passive: true })
    scroller.addEventListener("touchmove", onTouchMove, { passive: true })
    scroller.addEventListener("touchend", onTouchEnd)
    scroller.addEventListener("touchcancel", onTouchCancel)
    scroller.addEventListener("mousedown", onMouseDown)
    scroller.addEventListener("wheel", onWheel, { passive: true })
    scroller.addEventListener("focusin", onFocusIn)
    scroller.addEventListener("focusout", onFocusOut)
    viewport.addEventListener("resize", onResize)
    return () => {
      window.clearTimeout(timer)
      timer = 0
      cancelAnimationFrame(revealFrame)
      revealFrame = 0
      scroller.removeEventListener("touchstart", onTouchStart)
      scroller.removeEventListener("touchmove", onTouchMove)
      scroller.removeEventListener("touchend", onTouchEnd)
      scroller.removeEventListener("touchcancel", onTouchCancel)
      scroller.removeEventListener("mousedown", onMouseDown)
      scroller.removeEventListener("wheel", onWheel)
      scroller.removeEventListener("focusin", onFocusIn)
      scroller.removeEventListener("focusout", onFocusOut)
      viewport.removeEventListener("resize", onResize)
      block.style.height = ""
    }
  }, [])

  return <div ref={room} aria-hidden className="h-0" data-keyboard-room />
}

export default KeyboardRoom
