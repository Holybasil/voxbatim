import { db } from "@/lib/db"
import { parseEndpoint, readSubscriptionState } from "@/lib/push-db"
import { PRIVATE, failure, requireUser, unavailable } from "@/lib/require-user"

export const runtime = "nodejs"
export const maxDuration = 60

export const POST = async (request: Request) => {
  const auth = await requireUser(request)
  if (auth instanceof Response) return auth

  const endpoint = parseEndpoint(await request.json().catch(() => null))
  if (!endpoint) return failure("unusable payload", 400)

  try {
    return Response.json(await readSubscriptionState(db(), auth.userId, endpoint), { headers: PRIVATE })
  } catch (error) {
    return unavailable("push status", error)
  }
}
