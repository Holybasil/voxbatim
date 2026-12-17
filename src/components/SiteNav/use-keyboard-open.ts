"use client"

import { useSyncExternalStore } from "react"

const KEYBOARD_MIN_HEIGHT = 150

const subscribe = (onChange: () => void) => {
  const viewport = window.visualViewport
  viewport?.addEventListener("resize", onChange)
  return () => viewport?.removeEventListener("resize", onChange)
}

const snapshot = () => {
  const viewport = window.visualViewport
  return viewport ? window.innerHeight - viewport.height * viewport.scale > KEYBOARD_MIN_HEIGHT : false
}

export const useKeyboardOpen = () => useSyncExternalStore(subscribe, snapshot, () => false)
