import { type Permission, deviceName } from "./push-state"

const OPTED_OUT_KEY = "voxbatim:push-off"
const OWNER_KEY = "voxbatim:push-owner"
const TOPICS = ["day", "week"] as const

export type Topic = (typeof TOPICS)[number]

const storage = () => {
  try {
    return window.localStorage
  } catch {
    return undefined
  }
}

const read = (key: string) => {
  try {
    return storage()?.getItem(key) ?? null
  } catch {
    return null
  }
}

const write = (key: string, value: string | null) => {
  try {
    if (value === null) storage()?.removeItem(key)
    else storage()?.setItem(key, value)
  } catch {}
}

export const readOptedOut = () => read(OPTED_OUT_KEY) === "1"
export const writeOptedOut = (optedOut: boolean) => write(OPTED_OUT_KEY, optedOut ? "1" : null)
export const readOwner = () => read(OWNER_KEY)
export const writeOwner = (owner: string | null) => write(OWNER_KEY, owner)

export const pushSupported = () =>
  typeof window !== "undefined" &&
  "serviceWorker" in navigator &&
  "Notification" in window &&
  ("pushManager" in window || "PushManager" in window)

export const isStandalone = () =>
  typeof window !== "undefined" &&
  (window.matchMedia("(display-mode: standalone)").matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true)

export const currentPermission = (): Permission => (pushSupported() ? Notification.permission : "default")

const windowPushManager = () => (window as Window & { pushManager?: PushManager }).pushManager

export const localSubscription = async () => {
  if (!pushSupported()) return null
  const manager = windowPushManager() ?? (await navigator.serviceWorker.getRegistration())?.pushManager
  return manager ? manager.getSubscription() : null
}

const applicationServerKey = () => {
  const key = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY ?? ""
  const base64 = (key + "=".repeat((4 - (key.length % 4)) % 4)).replace(/-/g, "+").replace(/_/g, "/")
  return Uint8Array.from(atob(base64), char => char.charCodeAt(0))
}

export const subscribe = () => {
  const options = { userVisibleOnly: true, applicationServerKey: applicationServerKey() }
  const direct = windowPushManager()
  if (direct) return direct.subscribe(options)
  return navigator.serviceWorker.ready.then(registration => registration.pushManager.subscribe(options))
}

export const subscriptionBody = (subscription: PushSubscription) => {
  const json = subscription.toJSON()
  return {
    endpoint: subscription.endpoint,
    keys: { p256dh: json.keys?.p256dh ?? "", auth: json.keys?.auth ?? "" },
    device: deviceName(navigator.userAgent, navigator.maxTouchPoints),
  }
}

export const setBadge = async (count: number) => {
  try {
    if (count > 0) await navigator.setAppBadge?.(count)
    else await navigator.clearAppBadge?.()
  } catch {}
}

export const closeNotifications = async (keep: Record<Topic, boolean>) => {
  if (!("serviceWorker" in navigator)) return
  try {
    const registration = await navigator.serviceWorker.getRegistration()
    if (!registration) return
    for (const tag of TOPICS) {
      const shown = await registration.getNotifications({ tag })
      const close = keep[tag] ? shown.slice(0, -1) : shown
      close.forEach(notification => notification.close())
    }
  } catch {}
}

export const registerServiceWorker = () =>
  navigator.serviceWorker
    .register(new URL("./service-worker.ts", import.meta.url), { scope: "/", updateViaCache: "none" })
    .catch(error => console.error("service worker:", error))
