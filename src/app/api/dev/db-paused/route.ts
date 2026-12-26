import { cookies } from "next/headers"

import { isPausedDay } from "@/lib/db-paused"
import { DEV_DB_PAUSED_COOKIE } from "@/lib/dev-db-paused"

export const GET = async (request: Request) => {
  if (process.env.NODE_ENV !== "development") return new Response(null, { status: 404 })
  const params = new URL(request.url).searchParams
  const store = await cookies()
  if (params.has("off")) {
    store.delete(DEV_DB_PAUSED_COOKIE)
    return Response.json({ paused: null })
  }
  const until = params.get("until")
  if (!isPausedDay(until)) return Response.json({ error: "until must be YYYY-MM-DD" }, { status: 400 })
  store.set(DEV_DB_PAUSED_COOKIE, until, { path: "/", httpOnly: true, sameSite: "lax" })
  return Response.json({ paused: until })
}
