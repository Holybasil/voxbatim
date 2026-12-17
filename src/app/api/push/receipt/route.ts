import { db } from "@/lib/db"
import { parseEndpoint, recordReceipt } from "@/lib/push-db"
import { failure, refuseForeignOrigin, unavailable } from "@/lib/require-user"
import { MAX_ID_LENGTH } from "@/lib/units-payload"

export const runtime = "nodejs"
export const maxDuration = 60

export const POST = async (request: Request) => {
  const foreign = refuseForeignOrigin(request)
  if (foreign) return foreign

  const body = await request.json().catch(() => null)
  const endpoint = parseEndpoint(body)
  const id = typeof body?.id === "string" && body.id.length <= MAX_ID_LENGTH ? body.id : null
  if (!endpoint || !id) return failure("unusable payload", 400)

  try {
    await recordReceipt(db(), endpoint, id)
    return new Response(null, { status: 204 })
  } catch (error) {
    return unavailable("push receipt", error)
  }
}
