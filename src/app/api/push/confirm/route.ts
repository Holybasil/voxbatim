import { db } from "@/lib/db"
import { parseEndpoint, sendConfirmation } from "@/lib/push-db"
import { PRIVATE, failure, requireUser, unavailable } from "@/lib/require-user"

import { isPausedError } from "../../../../../shared/db-paused.ts"

export const runtime = "nodejs"
export const maxDuration = 60

export const POST = async (request: Request) => {
  const auth = await requireUser(request)
  if (auth instanceof Response) return auth

  const endpoint = parseEndpoint(await request.json().catch(() => null))
  if (!endpoint) return failure("unusable payload", 400)

  try {
    const outcome = await sendConfirmation(db(), auth.userId, endpoint)
    if (outcome === "sent") return Response.json({ ok: true }, { headers: PRIVATE })
    return failure(outcome === "gone" ? "subscription gone" : "no subscription", 409)
  } catch (error) {
    if (isPausedError(error)) return unavailable("push confirm", error)
    console.error("push confirm:", error)
    return failure("push unavailable", 502)
  }
}
