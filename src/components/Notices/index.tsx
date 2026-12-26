"use client"

import { X } from "lucide-react"
import { usePathname } from "next/navigation"

import { useEffect } from "react"

import { Button } from "@/components/ui/button"
import { untilLabel, untilMs } from "@/lib/db-paused"
import { Paused, probeDatabase } from "@/lib/pull"
import { getQueryClient } from "@/lib/query-client"
import { SIGN_IN_FAILURE_MESSAGES } from "@/lib/sign-in-failure"
import { signInHref } from "@/lib/sign-in-href"
import { takeSignInReturn } from "@/lib/sign-in-return"
import { checkNetwork, markOffline, useNotices } from "@/stores/notices"

const NOTICE =
  "flex flex-col items-start gap-2 rounded-card border border-fg/10 bg-panel py-3 pr-3 pl-4 text-meta text-fg-soft "
const RECHECK_MS = 10_000
const LONGEST_TIMEOUT_MS = 2 ** 31 - 1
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

const refetchPaused = () =>
  void getQueryClient().invalidateQueries({ predicate: query => query.state.error instanceof Paused })

const usePausedWatch = (until: string | null) => {
  useEffect(
    () =>
      useNotices.subscribe((state, before) => {
        if (before.paused && !state.paused) refetchPaused()
      }),
    [],
  )

  useEffect(() => {
    if (until === null) return
    const back = untilMs(until)
    let timer: number | undefined
    const schedule = () => {
      const wait = back - Date.now()
      if (wait <= 0) return
      timer = window.setTimeout(
        () => {
          if (Date.now() >= back) probeDatabase()
          else schedule()
        },
        Math.min(wait, LONGEST_TIMEOUT_MS),
      )
    }
    schedule()
    const onVisible = () => {
      if (document.visibilityState === "visible" && Date.now() >= back) probeDatabase()
    }
    window.addEventListener("visibilitychange", onVisible)
    return () => {
      window.clearTimeout(timer)
      window.removeEventListener("visibilitychange", onVisible)
    }
  }, [until])
}

const Notices = () => {
  const offline = useNotices(state => state.offline)
  const pausedUntil = useNotices(state => (state.paused ? state.pausedUntil : null))
  const toastsBottom = useNotices(state => state.toastsBottom)
  const pathname = usePathname()
  const allBroken = useNotices(state => state.broken)
  const broken = allBroken.filter(piece => piece.pathname === pathname)
  const dismissBroken = useNotices(state => state.dismissBroken)

  useNetworkWatch(offline)
  usePausedWatch(pausedUntil)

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

  const paused = pausedUntil !== null && !offline

  if (!offline && !paused && broken.length === 0) return null

  return (
    <div
      style={{
        translate:
          toastsBottom > 0
            ? `0 max(0px, calc(${toastsBottom}px + var(--spacing) * 2 - var(--spacing) * 16))`
            : undefined,
      }}
      className="pointer-events-none fixed top-16 right-4 z-toast flex w-[min(18.75rem,calc(100vw-2rem))] flex-col gap-2 transition-[translate] duration-300 ease-drawer motion-reduce:transition-none mentor-anim:transition-[right,translate] mentor-anim:duration-450 md:mentor-open:right-112 wide:mentor-open:right-[calc(var(--mentor-w)+--spacing(4))]"
    >
      {offline && (
        <p role="status" className={`${NOTICE} pointer-events-auto`}>
          You’re offline. Check your network.
        </p>
      )}
      {paused && (
        <p role="status" className={`${NOTICE} pointer-events-auto`}>
          This month’s database limit is used up. Until {untilLabel(pausedUntil)}, you can only listen and read captions
          and translations. Nothing you saved is lost.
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
