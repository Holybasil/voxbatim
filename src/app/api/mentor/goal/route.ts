import { db } from "@/lib/db"
import { parseGoal } from "@/lib/mentor-overview"
import { writeGoal } from "@/lib/mentor-panel-db"
import { requireUser } from "@/lib/require-user"

export const runtime = "nodejs"
export const maxDuration = 60

export const POST = async (request: Request) => {
  const auth = await requireUser(request)
  if (auth instanceof Response) return auth

  const text = parseGoal(await request.json().catch(() => null))
  if (text === null) return Response.json({ error: "unusable payload" }, { status: 400 })

  try {
    return Response.json({ goal: await writeGoal(db(), auth.userId, text) })
  } catch (error) {
    console.error("mentor goal:", error)
    return Response.json({ error: "storage unavailable" }, { status: 503 })
  }
}
