import { db } from "@/lib/db"
import { readOverview } from "@/lib/mentor-panel-db"
import { PRIVATE, requireUser, unavailable } from "@/lib/require-user"

export const runtime = "nodejs"
export const maxDuration = 60

export const POST = async (request: Request) => {
  const auth = await requireUser(request)
  if (auth instanceof Response) return auth

  try {
    return Response.json(await readOverview(db(), auth.userId), { headers: PRIVATE })
  } catch (error) {
    return unavailable("mentor overview", error)
  }
}
