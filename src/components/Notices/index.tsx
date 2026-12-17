"use client"

import { X } from "lucide-react"
import { usePathname } from "next/navigation"

import { useEffect } from "react"

import { Button } from "@/components/ui/button"
import { getQueryClient } from "@/lib/query-client"
import { SIGN_IN_FAILURE_MESSAGES } from "@/lib/sign-in-failure"
import { signInHref } from "@/lib/sign-in-href"
import { takeSignInReturn } from "@/lib/sign-in-return"
import { checkNetwork, markOffline, useNotices } from "@/stores/notices"

const NOTICE =
  "flex flex-col items-start gap-2 rounded-card border border-fg/10 bg-panel py-3 pr-3 pl-4 text-meta text-fg-soft "
const RECHECK_MS = 10_000
const SIGN_IN_NOTICE = "sign-in-failed"

const recheck = () => {
  void checkNetwork()
}

const unreachable = (data: unknown) =>
  typeof data === "object" && data !== null && (data as { reach?: unknown }).reach === "unreachable"

const useNetworkWatch = (offline: boolean) => {
  useEffect(() => {
    if (!navigator.onLine) markOffline()
    window.addEventListener("offline", markOffline)
    window.addEventListener("online", recheck)
    const client = getQueryClient()
    const stopQueries = client.getQueryCache().subscribe(event => {
      if (event.type !== "updated") return
      const { action } = event
      if (action.type === "error") recheck()
      else if (
        action.type === "success" &&
        !action.manual &&
        (useNotices.getState().offline || unreachable(action.data))
      )
        recheck()
    })
    const stopMutations = client.getMutationCache().subscribe(event => {
      if (event.type === "updated" && event.action.type === "error") recheck()
    })
    return () => {
      window.removeEventListener("offline", markOffline)
      window.removeEventListener("online", recheck)
      stopQueries()
      stopMutations()
    }
  }, [])

  useEffect(() => {
    if (!offline) return
    const timer = window.setInterval(recheck, RECHECK_MS)
    const onVisible = () => {
      if (document.visibilityState === "visible") recheck()
    }
    document.addEventListener("visibilitychange", onVisible)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener("visibilitychange", onVisible)
    }
  }, [offline])
}

const Notices = () => {
  const offline = useNotices(state => state.offline)
  const pathname = usePathname()
  const allBroken = useNotices(state => state.broken)
  const broken = allBroken.filter(piece => piece.pathname === pathname)
  const dismissBroken = useNotices(state => state.dismissBroken)

  useNetworkWatch(offline)

  useEffect(() => {
    const returned = takeSignInReturn()
    const notices = useNotices.getState()
    if (!returned || returned.reason === "cancelled" || notices.broken.some(piece => piece.id === SIGN_IN_NOTICE))
      return
    notices.reportBroken({
      id: SIGN_IN_NOTICE,
      pathname: window.location.pathname,
      message: SIGN_IN_FAILURE_MESSAGES[returned.reason],
      retry:
        returned.reason === "failed" || returned.reason === "expired"
          ? () => window.location.assign(signInHref(returned.from))
          : null,
    })
  }, [])

  useEffect(() => {
    useNotices.getState().keepBrokenOn(pathname)
  }, [pathname])

  if (!offline && broken.length === 0) return null

  return (
    <div className="pointer-events-none fixed top-16 right-4 z-toast flex w-[min(18.75rem,calc(100vw-2rem))] flex-col gap-2 mentor-anim:transition-[right] mentor-anim:duration-450 mentor-anim:ease-drawer md:mentor-open:right-112 wide:mentor-open:right-[calc(var(--mentor-w)+--spacing(4))]">
      {offline && (
        <p role="status" className={`${NOTICE} pointer-events-auto`}>
          You’re offline. Check your network.
        </p>
      )}
      {broken.map(piece => (
        <div key={piece.id} role="alert" className={`${NOTICE} pointer-events-auto`}>
          <div className="flex w-full items-start gap-2">
            <p className="min-w-0 flex-1">{piece.message}</p>
            <Button
              variant="icon"
              aria-label="Dismiss"
              onClick={() => dismissBroken(piece.id)}
              className="-my-3 -mr-1.5 shrink-0"
            >
              <X className="size-4"></X>
            </Button>
          </div>
          {piece.retry && (
            <Button
              size="sm"
              onClick={() => {
                dismissBroken(piece.id)
                piece.retry?.()
              }}
            >
              Try again
            </Button>
          )}
        </div>
      ))}
    </div>
  )
}

export default Notices
