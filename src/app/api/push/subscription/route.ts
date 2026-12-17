import { db } from "@/lib/db"
import { deleteOwnSubscription, parseEndpoint, parseSubscription, saveSubscription } from "@/lib/push-db"
import { PRIVATE, failure, requireUser, unavailable } from "@/lib/require-user"

export const runtime = "nodejs"
export const maxDuration = 60

export const POST = async (request: Request) => {
  const auth = await requireUser(request)
  if (auth instanceof Response) return auth

  const input = parseSubscription(await request.json().catch(() => null))
  const origin = request.headers.get("origin")
  if (!input || !origin) return failure("unusable payload", 400)

  try {
    await saveSubscription(db(), auth.userId, origin, input)
    return Response.json({ ok: true }, { headers: PRIVATE })
  } catch (error) {
    return unavailable("push subscription save", error)
  }
}

export const DELETE = async (request: Request) => {
  const auth = await requireUser(request)
  if (auth instanceof Response) return auth

  const endpoint = parseEndpoint(await request.json().catch(() => null))
  if (!endpoint) return failure("unusable payload", 400)

  try {
    await deleteOwnSubscription(db(), auth.userId, endpoint)
    return Response.json({ ok: true }, { headers: PRIVATE })
  } catch (error) {
    return unavailable("push subscription delete", error)
  }
}
