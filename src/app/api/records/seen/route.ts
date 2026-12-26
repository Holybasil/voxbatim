import { db } from "@/lib/db"
import { markRecordSeen } from "@/lib/records-db"
import { requireUser, unavailable } from "@/lib/require-user"
import { MAX_ID_LENGTH } from "@/lib/units-payload"

export const runtime = "nodejs"
export const maxDuration = 60

export const POST = async (request: Request) => {
  const auth = await requireUser(request)
  if (auth instanceof Response) return auth

  const body = await request.json().catch(() => null)
  const id = typeof body?.id === "string" && body.id.length <= MAX_ID_LENGTH ? body.id : null
  if (!id) return Response.json({ error: "unusable payload" }, { status: 400 })

  try {
    await markRecordSeen(db(), auth.userId, id)
    return Response.json({ ok: true })
  } catch (error) {
    return unavailable("records seen", error)
  }
}
