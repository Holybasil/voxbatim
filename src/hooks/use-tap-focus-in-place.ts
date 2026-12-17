"use client"

import { type MouseEvent, type TouchEvent, useState } from "react"

import { keyboardHeight } from "@/lib/keyboard-room"

type Field = HTMLInputElement | HTMLTextAreaElement
type Point = { clientX: number; clientY: number }

const TAP_MOVE_LIMIT = 10
const KEYBOARD_MIN_HEIGHT = 150
const HOLD_TOP = 16
const HOLD_LIMIT_MS = 1000

const keyboardOpen = (viewport: VisualViewport) =>
  keyboardHeight(document.documentElement.clientHeight, viewport.height, viewport.scale) > 0

const placeCaret = (field: Field, point: Point | undefined) => {
  if (!point || field.value === "" || typeof document.caretPositionFromPoint !== "function") return
  const position = document.caretPositionFromPoint(point.clientX, point.clientY)
  if (!position || position.offsetNode !== field || field.selectionStart === null) return
  field.setSelectionRange(position.offset, position.offset)
}

const focusInPlace = (field: Field) => {
  const { opacity, transform, transition } = field.style
  field.style.transition = "none"
  field.style.opacity = "0"
  field.style.transform = "translateY(-2000px)"
  try {
    field.focus({ preventScroll: true })
  } finally {
    field.style.opacity = opacity
    field.style.transform = transform
    field.style.transition = transition
  }
}

const holdAtTopUntilKeyboard = (field: Field) => {
  const viewport = window.visualViewport
  if (!viewport) return
  const { opacity, transform, transition } = field.style
  const startHeight = viewport.height
  field.style.transition = "none"
  field.style.opacity = "0"
  field.style.transform = `translateY(${HOLD_TOP - field.getBoundingClientRect().top}px)`
  let timer = 0
  const onResize = () => {
    if (viewport.height < startHeight - KEYBOARD_MIN_HEIGHT) restore()
  }
  const restore = () => {
    window.clearTimeout(timer)
    viewport.removeEventListener("resize", onResize)
    field.removeEventListener("blur", restore)
    field.style.opacity = opacity
    field.style.transform = transform
    field.style.transition = transition
  }
  viewport.addEventListener("resize", onResize)
  field.addEventListener("blur", restore)
  timer = window.setTimeout(restore, HOLD_LIMIT_MS)
}

export const createTapFocus = () => {
  let start: { x: number; y: number } | null = null
  let moved = false
  let holdOnMouseDown = false
  return {
    touchStart: (count: number, touch: Point | undefined) => {
      start = count === 1 && touch ? { x: touch.clientX, y: touch.clientY } : null
      moved = false
      holdOnMouseDown = false
    },
    touchMove: (touch: Point | undefined) => {
      if (!touch || !start) return
      if (Math.abs(touch.clientX - start.x) > TAP_MOVE_LIMIT || Math.abs(touch.clientY - start.y) > TAP_MOVE_LIMIT) {
        moved = true
      }
    },
    touchEnd: (field: Field, point: Point | undefined, preventDefault: () => void) => {
      const tap = start !== null && !moved
      start = null
      const viewport = window.visualViewport
      if (!tap || !viewport || viewport.scale !== 1) return
      if (document.activeElement === field || !document.hasFocus()) {
        holdOnMouseDown = !keyboardOpen(viewport)
        return
      }
      preventDefault()
      focusInPlace(field)
      placeCaret(field, point)
    },
    mouseDown: (field: Field) => {
      if (!holdOnMouseDown) return
      holdOnMouseDown = false
      holdAtTopUntilKeyboard(field)
    },
    touchCancel: () => {
      start = null
    },
  }
}

export const useTapFocusInPlace = (enabled: boolean) => {
  const [tap] = useState(createTapFocus)
  if (!enabled) return undefined
  return {
    onTouchStart: (event: TouchEvent<Field>) => tap.touchStart(event.touches.length, event.touches[0]),
    onMouseDown: (event: MouseEvent<Field>) => tap.mouseDown(event.currentTarget),
    onTouchMove: (event: TouchEvent<Field>) => tap.touchMove(event.touches[0]),
    onTouchEnd: (event: TouchEvent<Field>) =>
      tap.touchEnd(event.currentTarget, event.changedTouches[0], () => event.preventDefault()),
    onTouchCancel: tap.touchCancel,
  }
}
