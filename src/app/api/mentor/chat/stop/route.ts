import { stopAnswer } from "@/lib/answer-rows"
import { db } from "@/lib/db"
import { parseChatStopRequest } from "@/lib/mentor-panel-prompts"
import { scopeOf, scopeSessionId } from "@/lib/mentor-scope"
import { chatTable, ensureScopeSession, isOpenPracticeSession } from "@/lib/mentor-session-db"
import { failure, requireUser, unavailable } from "@/lib/require-user"

export const runtime = "nodejs"

export const POST = async (request: Request) => {
  const auth = await requireUser(request)
  if (auth instanceof Response) return auth
  const { userId } = auth

  const input = parseChatStopRequest(await request.json().catch(() => null))
  if (!input) return failure("unusable payload", 400)
  const sql = db()

  try {
    let sessionId: string
    if ("sessionId" in input) {
      sessionId = input.sessionId
      if (!(await isOpenPracticeSession(sql, userId, sessionId))) return failure("session closed", 409)
    } else {
      sessionId = scopeSessionId(userId, scopeOf(input.place))
      await ensureScopeSession(sql, userId, sessionId)
    }
    return Response.json(await stopAnswer(sql, chatTable(sessionId), userId, input.id, input.text))
  } catch (error) {
    return unavailable("mentor chat stop storage", error)
  }
}
