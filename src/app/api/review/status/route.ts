import { db } from "@/lib/db"
import { PRIVATE, requireUser } from "@/lib/require-user"
import type { StatusResponse } from "@/lib/review-api"
import { readToday } from "@/lib/review-db"
import { parseTodayRequest } from "@/lib/review-grade"
import { leftOf } from "@/lib/review-remaining"

export const runtime = "nodejs"
export const maxDuration = 60

export const POST = async (request: Request) => {
  const auth = await requireUser(request)
  if (auth instanceof Response) return auth

  const input = parseTodayRequest(await request.json().catch(() => null))
  if (!input) return Response.json({ error: "unusable payload" }, { status: 400 })

  try {
    const plan = await readToday(db(), auth.userId, input)
    const status: StatusResponse = plan
      ? { planned: true, done: plan.doneToday, left: leftOf(plan) }
      : { planned: false, done: 0, left: 0 }
    return Response.json(status, { headers: PRIVATE })
  } catch (error) {
    console.error("review status:", error)
    return Response.json({ error: "storage unavailable" }, { status: 503 })
  }
}
