"use client"

import { type MouseEvent, type PointerEvent, type TouchEvent, useRef } from "react"

const TAP_MOVE_LIMIT = 10

export const typesWithoutTapping = () => typeof window !== "undefined" && window.matchMedia("(pointer: fine)").matches

export const dismissKeyboardAfterSend = (field: HTMLElement | null) => {
  if (!typesWithoutTapping()) field?.blur()
}

export const pressBoxToFocus = (event: MouseEvent<HTMLElement>, field: HTMLElement | null, inPlace = false) => {
  if (event.target !== event.currentTarget) return
  event.preventDefault()
  field?.focus({ preventScroll: inPlace })
}

export const useSendTap = (onTap?: () => void) => {
  const start = useRef<{ x: number; y: number } | null>(null)
  const moved = useRef(false)
  const composing = useRef(false)
  return {
    form: {
      onCompositionStart: () => {
        composing.current = true
      },
      onCompositionEnd: () => {
        composing.current = false
      },
    },
    button: {
      onPointerDown: (event: PointerEvent<HTMLButtonElement>) => {
        if (event.pointerType === "mouse") event.preventDefault()
      },
      onTouchStart: (event: TouchEvent<HTMLButtonElement>) => {
        const touch = event.touches[0]
        start.current = event.touches.length === 1 && touch ? { x: touch.clientX, y: touch.clientY } : null
        moved.current = false
      },
      onTouchMove: (event: TouchEvent<HTMLButtonElement>) => {
        const touch = event.touches[0]
        const from = start.current
        if (!touch || !from) return
        if (Math.abs(touch.clientX - from.x) > TAP_MOVE_LIMIT || Math.abs(touch.clientY - from.y) > TAP_MOVE_LIMIT) {
          moved.current = true
        }
      },
      onTouchEnd: (event: TouchEvent<HTMLButtonElement>) => {
        const tap = start.current !== null && !moved.current
        start.current = null
        if (!tap || composing.current) return
        event.preventDefault()
        const button = event.currentTarget
        if (onTap) onTap()
        else button.form?.requestSubmit(button)
      },
      onTouchCancel: () => {
        start.current = null
      },
    },
  }
}
