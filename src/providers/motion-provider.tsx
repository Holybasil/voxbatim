"use client"

import { LazyMotion } from "motion/react"
import { usePathname } from "next/navigation"

import { type ReactNode, useEffect, useRef, useState } from "react"

import { loadWithRetry, pageOf, safeToReload } from "@/lib/retry-import"
import { hasChanges, useNoteDrafts } from "@/stores/note-drafts"
import { checkNetwork } from "@/stores/notices"

const RETRY_MS = 10_000
const RELOADED_KEY = "motion-features-reloaded"

const waitToRetry = () =>
  new Promise<void>(resolve => {
    const done = () => {
      window.clearTimeout(timer)
      window.removeEventListener("online", done)
      resolve()
    }
    const timer = window.setTimeout(done, RETRY_MS)
    window.addEventListener("online", done)
  })

const reloadedBefore = () => {
  try {
    return window.sessionStorage.getItem(RELOADED_KEY) !== null
  } catch {
    return true
  }
}

const markReloaded = () => {
  try {
    window.sessionStorage.setItem(RELOADED_KEY, "1")
    return true
  } catch {
    return false
  }
}

const MotionProvider = ({ children }: { children: ReactNode }) => {
  const page = pageOf(usePathname())
  const seenPage = useRef(page)
  const [reloadWanted, setReloadWanted] = useState(false)

  const [features] = useState(
    () => () =>
      loadWithRetry(() => import("@/lib/motion-features").then(loaded => loaded.domMax), {
        checkNetwork,
        wait: waitToRetry,
        wantReload: () => setReloadWanted(true),
      }).then(domMax => {
        setReloadWanted(false)
        return domMax
      }),
  )

  useEffect(() => {
    const changedPage = seenPage.current !== page
    seenPage.current = page
    if (!reloadWanted || !changedPage || reloadedBefore()) return
    const safe = safeToReload({
      page,
      unsavedNote: Object.values(useNoteDrafts.getState().drafts).some(hasChanges),
      mentorOpen: document.documentElement.dataset.mentor === "open",
    })
    if (safe && markReloaded()) window.location.reload()
  }, [reloadWanted, page])

  return (
    <LazyMotion strict features={features}>
      {children}
    </LazyMotion>
  )
}

export default MotionProvider
