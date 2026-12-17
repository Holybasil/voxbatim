const STORAGE_KEY = "voxbatim:dismissed-bubbles"

export interface Dismissed {
  day: string
  ids: readonly string[]
}

export const NO_DISMISSED: Dismissed = { day: "", ids: [] }

export const parseDismissed = (raw: string | null): Dismissed => {
  if (raw === null) return NO_DISMISSED
  try {
    const value: unknown = JSON.parse(raw)
    if (typeof value !== "object" || value === null) return NO_DISMISSED
    const { day, ids } = value as Record<string, unknown>
    if (typeof day !== "string" || !Array.isArray(ids)) return NO_DISMISSED
    return { day, ids: ids.filter((id): id is string => typeof id === "string") }
  } catch {
    return NO_DISMISSED
  }
}

export const dismissedOn = (dismissed: Dismissed, today: string): ReadonlySet<string> =>
  new Set(dismissed.day === today ? dismissed.ids : [])

export const withDismissed = (dismissed: Dismissed, id: string, today: string): Dismissed => {
  const ids = dismissed.day === today ? dismissed.ids : []
  return { day: today, ids: ids.includes(id) ? ids : [...ids, id] }
}

export const readDismissed = (): Dismissed => {
  try {
    return parseDismissed(window.localStorage.getItem(STORAGE_KEY))
  } catch {
    return NO_DISMISSED
  }
}

export const storeDismissed = (dismissed: Dismissed) => {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(dismissed))
  } catch {}
}

export const forgetDismissedBubbles = () => {
  try {
    window.localStorage.removeItem(STORAGE_KEY)
  } catch {}
}

export const onDismissedChange = (listener: () => void) => {
  const onStorage = (event: StorageEvent) => {
    if (event.key === STORAGE_KEY || event.key === null) listener()
  }
  window.addEventListener("storage", onStorage)
  return () => window.removeEventListener("storage", onStorage)
}
