import { cookies } from "next/headers"
import "server-only"

import { isPausedDay } from "./db-paused"

export const DEV_DB_PAUSED_COOKIE = "voxbatim_dev_db_paused"

const QUOTA_BODY = "Your project has exceeded the data transfer quota."

export const devPausedUntil = async (): Promise<string | null> => {
  if (process.env.NODE_ENV !== "development") return null
  try {
    const value = (await cookies()).get(DEV_DB_PAUSED_COOKIE)?.value
    return isPausedDay(value) ? value : null
  } catch {
    return null
  }
}

export const devPausedFetch = async (input: RequestInfo | URL, init?: RequestInit) =>
  (await devPausedUntil()) ? new Response(QUOTA_BODY, { status: 402 }) : fetch(input, init)
