import type { Session } from "./auth-config"

export const LAN_SIGNED_OUT_COOKIE_NAME = "voxbatim_lan_signed_out"
export const LAN_ACCOUNT_FILE = ".dev-lan-account.json"

export const isLanSignInRequest = (env: Record<string, string | undefined>, host: string | null) =>
  env.NODE_ENV === "development" &&
  env.DEV_LAN_SIGN_IN === "1" &&
  Boolean(env.NEXT_PUBLIC_DEV_LAN_HOST) &&
  host === `${env.NEXT_PUBLIC_DEV_LAN_HOST}:3001`

export const isLanMarkHost = (hostname: string, lanHostname = process.env.NEXT_PUBLIC_DEV_LAN_HOST) =>
  Boolean(lanHostname) && hostname === lanHostname

export const parseLanAccount = (raw: string | null): Session | null => {
  if (!raw) return null
  let value: unknown
  try {
    value = JSON.parse(raw)
  } catch {
    return null
  }
  if (typeof value !== "object" || value === null) return null
  const { sub, email, name, picture, account } = value as Record<string, unknown>
  if (typeof sub !== "string" || !sub) return null
  if (typeof email !== "string" || !email) return null
  if (typeof name !== "string" || typeof picture !== "string") return null
  return { sub, email, name, picture, account: typeof account === "string" && account ? account : null }
}

export const isLanWriteAllowed = (method: string, origin: string | null, host: string | null) => {
  if (method === "GET" || method === "HEAD") return true
  if (!origin || !host) return false
  try {
    return new URL(origin).host === host
  } catch {
    return false
  }
}
