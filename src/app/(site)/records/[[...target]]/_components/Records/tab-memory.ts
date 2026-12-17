import { useSyncExternalStore } from "react"

import { SCROLL_ENTRY, replaceAddress } from "@/lib/entry-state"
import type { RecordsTarget } from "@/lib/records"
import { type RecordsTab, isRecordsTab, recordsPath } from "@/lib/records-route"

const KEY = "vox-records-tab"
const listeners = new Set<() => void>()

const read = (): RecordsTab | null => {
  try {
    const value = window.localStorage.getItem(KEY)
    return isRecordsTab(value) ? value : null
  } catch {
    return null
  }
}

export const rememberTab = (tab: RecordsTab) => {
  if (read() === tab) return
  try {
    window.localStorage.setItem(KEY, tab)
  } catch {}
  for (const listener of listeners) listener()
}

const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export const useRememberedTab = () => useSyncExternalStore(subscribe, read, () => null)

export const showTab = (target: RecordsTarget, tab: RecordsTab) => {
  rememberTab(tab)
  replaceAddress(recordsPath(target, tab), { [SCROLL_ENTRY]: 0 })
}
