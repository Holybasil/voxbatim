import { db } from "@/lib/db"
import { isDayKey, isTimeZone } from "@/lib/records"
import { readRecordsWeek } from "@/lib/records-db"
import { PRIVATE, requireUser } from "@/lib/require-user"

export const runtime = "nodejs"
export const maxDuration = 60

export const POST = async (request: Request) => {
  const auth = await requireUser(request)
  if (auth instanceof Response) return auth

  const body = await request.json().catch(() => null)
  if (!isTimeZone(body?.timeZone) || !isDayKey(body?.start)) {
    return Response.json({ error: "unusable payload" }, { status: 400 })
  }

  try {
    return Response.json(await readRecordsWeek(db(), auth.userId, body.timeZone, body.start), {
      headers: PRIVATE,
    })
  } catch (error) {
    console.error("records week:", error)
    return Response.json({ error: "storage unavailable" }, { status: 503 })
  }
}
