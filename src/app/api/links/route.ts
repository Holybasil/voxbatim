import { db } from "@/lib/db"
import { readLinks } from "@/lib/link-db"
import { requireUser } from "@/lib/require-user"

export const runtime = "nodejs"

export const GET = async (request: Request) => {
  const auth = await requireUser(request)
  if (auth instanceof Response) return auth

  try {
    return Response.json(await readLinks(db(), auth.userId))
  } catch (error) {
    console.error("links:", error)
    return Response.json({ error: "storage unavailable" }, { status: 503 })
  }
}
