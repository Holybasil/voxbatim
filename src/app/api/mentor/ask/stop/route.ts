import { stopAnswer } from "@/lib/answer-rows"
import { db } from "@/lib/db"
import { sentenceTable } from "@/lib/mentor-db"
import { failure, requireUser, unavailable } from "@/lib/require-user"
import { parseStopRequest } from "@/lib/sentence-analysis"

export const runtime = "nodejs"

export const POST = async (request: Request) => {
  const auth = await requireUser(request)
  if (auth instanceof Response) return auth

  let body: unknown = null
  try {
    body = await request.json()
  } catch {}

  const input = parseStopRequest(body)
  if (!input) return failure("unusable payload", 400)

  const table = sentenceTable({ userId: auth.userId, slug: input.slug, sentenceText: input.sentenceText })
  try {
    return Response.json(await stopAnswer(db(), table, auth.userId, input.id, input.text))
  } catch (error) {
    return unavailable("mentor ask stop storage", error)
  }
}
