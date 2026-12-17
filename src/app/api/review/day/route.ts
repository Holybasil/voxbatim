import { db } from "@/lib/db"
import { PRIVATE, requireUser } from "@/lib/require-user"
import { readDay } from "@/lib/review-db"
import { parseSummaryRequest } from "@/lib/review-grade"

export const runtime = "nodejs"
export const maxDuration = 60

export const POST = async (request: Request) => {
  const auth = await requireUser(request)
  if (auth instanceof Response) return auth

  const input = parseSummaryRequest(await request.json().catch(() => null))
  if (!input) return Response.json({ error: "unusable payload" }, { status: 400 })

  try {
    return Response.json(await readDay(db(), auth.userId, input.sessionId), { headers: PRIVATE })
  } catch (error) {
    console.error("review day:", error)
    return Response.json({ error: "storage unavailable" }, { status: 503 })
  }
}
