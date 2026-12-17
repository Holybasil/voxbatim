"use client"

import { useSyncExternalStore } from "react"

const NO_KEYBOARD_PX = 60

const subscribe = (onChange: () => void) => {
  const viewport = window.visualViewport
  let frame = 0
  const settle = () => {
    cancelAnimationFrame(frame)
    frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => {
        frame = 0
        onChange()
      })
    })
  }
  viewport?.addEventListener("resize", settle)
  viewport?.addEventListener("scroll", settle)
  return () => {
    cancelAnimationFrame(frame)
    viewport?.removeEventListener("resize", settle)
    viewport?.removeEventListener("scroll", settle)
  }
}

const snapshot = () => {
  const viewport = window.visualViewport
  if (!viewport) return "0 0"
  const height = Math.round(viewport.height)
  if (viewport.scale !== 1) return `0 ${height}`
  const covered = Math.max(0, Math.round(document.documentElement.clientHeight - viewport.offsetTop - viewport.height))
  return `${covered > NO_KEYBOARD_PX ? covered : 0} ${height}`
}

const subscribeNone = () => () => {}

export const useKeyboardInset = (active: boolean) => {
  const box = useSyncExternalStore(active ? subscribe : subscribeNone, active ? snapshot : () => "0 0", () => "0 0")
  const [covered, visible] = box.split(" ").map(Number)
  return { covered, visible }
}
