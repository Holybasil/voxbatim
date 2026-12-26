import { db } from "@/lib/db"
import { readPractiseLeft } from "@/lib/records-db"
import { PRIVATE, requireUser, unavailable } from "@/lib/require-user"

export const runtime = "nodejs"
export const maxDuration = 60

export const POST = async (request: Request) => {
  const auth = await requireUser(request)
  if (auth instanceof Response) return auth

  try {
    return Response.json({ practise: await readPractiseLeft(db(), auth.userId) }, { headers: PRIVATE })
  } catch (error) {
    return unavailable("mentor practise left", error)
  }
}
