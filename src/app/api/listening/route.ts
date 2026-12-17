import { db } from "@/lib/db"
import { readListeningTotals } from "@/lib/listening-db"
import { parseListeningPayload } from "@/lib/listening-payload"
import { requireUser, unavailable } from "@/lib/require-user"

export const runtime = "nodejs"

const body = async (request: Request) => {
  try {
    return await request.json()
  } catch {
    return null
  }
}

export const GET = async (request: Request) => {
  const auth = await requireUser(request)
  if (auth instanceof Response) return auth

  try {
    return Response.json({ listening: await readListeningTotals(db(), auth.userId) })
  } catch (error) {
    return unavailable("listening", error)
  }
}

export const POST = async (request: Request) => {
  const auth = await requireUser(request)
  if (auth instanceof Response) return auth

  const listening = parseListeningPayload(await body(request))
  if (!listening) return Response.json({ error: "unusable payload" }, { status: 400 })

  try {
    await db().query("insert into episode_listening (user_id, slug, seconds) values ($1, $2, $3)", [
      auth.userId,
      listening.slug,
      listening.seconds,
    ])
    return new Response(null, { status: 204 })
  } catch (error) {
    return unavailable("listening", error)
  }
}
