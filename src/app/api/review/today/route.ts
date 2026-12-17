import { db } from "@/lib/db"
import { requireUser } from "@/lib/require-user"
import type { TodayResponse } from "@/lib/review-api"
import { readToday } from "@/lib/review-db"
import { parseTodayRequest } from "@/lib/review-grade"

export const runtime = "nodejs"
export const maxDuration = 60

export const POST = async (request: Request) => {
  const auth = await requireUser(request)
  if (auth instanceof Response) return auth

  const input = parseTodayRequest(await request.json().catch(() => null))
  if (!input) return Response.json({ error: "unusable payload" }, { status: 400 })

  try {
    const plan = await readToday(db(), auth.userId, input)
    return Response.json((plan ? { status: "ready", plan } : { status: "preparing" }) satisfies TodayResponse)
  } catch (error) {
    console.error("review today:", error)
    return Response.json({ error: "storage unavailable" }, { status: 503 })
  }
}
