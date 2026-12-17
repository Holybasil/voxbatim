export type Permission = "default" | "granted" | "denied"

export interface PushEnv {
  standalone: boolean
  supported: boolean
  permission: Permission
}

export type PushMenu = { kind: "hidden" } | { kind: "denied" } | { kind: "toggle"; on: boolean }

export interface ServerState {
  exists: boolean
  lastSentAt: string | null
  lastReceiptAt: string | null
}

export type SyncAction = "none" | "subscribe" | "resubscribe" | "unsubscribe"

export const RECEIPT_GRACE_MS = 15 * 60 * 1000

const shows = (env: PushEnv) => env.standalone && env.supported

export const pushMenu = (
  env: PushEnv,
  { optedOut, subscribed }: { optedOut: boolean; subscribed: boolean },
): PushMenu => {
  if (!shows(env)) return { kind: "hidden" }
  if (env.permission === "denied") return { kind: "denied" }
  return { kind: "toggle", on: subscribed && !optedOut && env.permission === "granted" }
}

const missedReceipt = ({ lastSentAt, lastReceiptAt }: ServerState, now: number) => {
  if (lastSentAt === null) return false
  const sent = Date.parse(lastSentAt)
  if (now - sent <= RECEIPT_GRACE_MS) return false
  return lastReceiptAt === null || Date.parse(lastReceiptAt) < sent
}

export const syncAction = ({
  env,
  optedOut,
  local,
  server,
  now,
}: {
  env: PushEnv
  optedOut: boolean
  local: { endpoint: string } | null
  server: ServerState | null
  now: number
}): SyncAction => {
  if (!shows(env)) return "none"
  if (optedOut) return local ? "unsubscribe" : "none"
  if (env.permission !== "granted") return "none"
  if (!local) return "subscribe"
  if (!server) return "none"
  return !server.exists || missedReceipt(server, now) ? "resubscribe" : "none"
}

export const badgeFor = ({
  optedOut,
  permission,
  count,
}: {
  optedOut: boolean
  permission: Permission
  count: number
}) => (optedOut || permission !== "granted" ? 0 : count)

export const deviceName = (userAgent: string, maxTouchPoints: number) => {
  if (/iPhone/.test(userAgent)) return "iPhone"
  if (/iPad/.test(userAgent) || (/Macintosh/.test(userAgent) && maxTouchPoints > 1)) return "iPad"
  if (/Macintosh/.test(userAgent)) return "Mac"
  if (/Android/.test(userAgent)) return "Android"
  return "Other"
}
