"use client"

import { useEffect } from "react"

import { Button } from "@/components/ui/button"
import { disarmCrashSwitch } from "@/lib/crash-switch"
import { markOffline } from "@/stores/notices"

const SiteError = ({ error, retry }: { error: unknown; retry: () => void }) => {
  useEffect(() => {
    console.error(error)
  }, [error])

  const tryAgain = () => {
    if (navigator.onLine) {
      disarmCrashSwitch()
      retry()
    } else markOffline()
  }

  return (
    <main
      role="alert"
      className="absolute inset-0 flex flex-col items-center justify-center gap-4 px-4 pt-[var(--chrome-top)] pb-[var(--chrome-bottom)] text-center md:px-6"
    >
      <p className="text-meta text-fg-muted">Couldn’t load this page.</p>
      <Button onClick={tryAgain}>Try again</Button>
    </main>
  )
}

export default SiteError
