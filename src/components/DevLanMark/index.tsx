"use client"

import { useSyncExternalStore } from "react"

import { isLanMarkHost } from "@/lib/lan-sign-in"

const IS_DEVELOPMENT = process.env.NODE_ENV === "development"

const subscribe = () => () => {}
const onLanHost = () => isLanMarkHost(window.location.hostname)
const onServer = () => false

const DevLanMark = () => {
  const shown = useSyncExternalStore(subscribe, onLanHost, onServer)
  if (!IS_DEVELOPMENT || !shown) return null
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none fixed top-0 left-0 z-top-band size-9 rounded-br-full bg-caution"
    ></div>
  )
}

export default DevLanMark
