"use client"

import { useEffect } from "react"

import { useMe } from "@/hooks/use-me"
import { useBubble } from "@/lib/mentor-panel-sync"
import { closeNotifications, pushSupported, registerServiceWorker, setBadge } from "@/lib/push-client"
import { badgeFor } from "@/lib/push-state"
import { syncDevice } from "@/lib/push-sync"
import { usePushDevice } from "@/stores/push"

import { unseenCount } from "../../../shared/unseen.ts"

const PushBadge = () => {
  const answer = useBubble(true).data
  const checked = usePushDevice(state => state.checked)
  const optedOut = usePushDevice(state => state.optedOut)
  const permission = usePushDevice(state => state.permission)
  const notes = answer?.reach === "ok" ? answer.data : null

  useEffect(() => {
    if (!checked || !notes) return
    void setBadge(badgeFor({ optedOut, permission, count: unseenCount(notes) }))
    void closeNotifications({
      day: Boolean(notes.day && !notes.day.seen && !notes.day.empty),
      week: Boolean(notes.week && !notes.week.seen),
    })
  }, [checked, notes, optedOut, permission])

  return null
}

const PushSync = () => {
  const state = useMe()
  const signedIn = state.status === "signed-in" ? state.me : null
  const account = signedIn?.sub ?? null
  const standalone = usePushDevice(store => store.standalone)

  useEffect(() => {
    if (pushSupported()) void registerServiceWorker()
  }, [])

  useEffect(() => {
    if (!account) return
    const run = () => {
      if (document.visibilityState === "visible") void syncDevice(account)
    }
    run()
    document.addEventListener("visibilitychange", run)
    return () => document.removeEventListener("visibilitychange", run)
  }, [account])

  return account && standalone ? <PushBadge></PushBadge> : null
}

export default PushSync
