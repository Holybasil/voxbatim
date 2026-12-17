import { db } from "@/lib/db"
import { requireUser } from "@/lib/require-user"
import { judgeSenses } from "@/lib/sense-db"
import { refuseNotSetUp } from "@/lib/set-up"

export const runtime = "nodejs"
export const maxDuration = 60

export const POST = async (request: Request) => {
  const auth = await requireUser(request)
  if (auth instanceof Response) return auth
  const notSetUp = refuseNotSetUp("mentor")
  if (notSetUp) return notSetUp

  try {
    const outcome = await judgeSenses(db(), auth.userId, null)
    return Response.json(outcome, { status: outcome.fuse ? 429 : 200 })
  } catch (error) {
    console.error("units senses:", error)
    return Response.json({ error: "storage unavailable" }, { status: 503 })
  }
}
