import { db } from "@/lib/db"
import { chargeModelCall } from "@/lib/mentor-db"
import { summarizeSession } from "@/lib/mentor-model"
import { streamResponse } from "@/lib/mentor-stream"
import { failure, requireUser } from "@/lib/require-user"
import type { SummaryAnswer } from "@/lib/review-api"
import { claimSummary, failSummary, finishSummary, readSessionAttempts, readSummary } from "@/lib/review-db"
import { type Summary, parseSummaryRequest } from "@/lib/review-grade"
import { refuseNotSetUp } from "@/lib/set-up"

export const runtime = "nodejs"
export const maxDuration = 60

export const POST = async (request: Request) => {
  const auth = await requireUser(request)
  if (auth instanceof Response) return auth
  const notSetUp = refuseNotSetUp("mentor")
  if (notSetUp) return notSetUp

  const input = parseSummaryRequest(await request.json().catch(() => null))
  if (!input) return failure("unusable payload", 400)

  const sql = db()
  let session: Awaited<ReturnType<typeof readSessionAttempts>>
  let previous: Summary | null
  try {
    const stored = await readSummary(sql, auth.userId, input.sessionId)
    previous = stored?.body ?? null
    if (stored?.status === "done" && previous && !stored.behind) {
      return Response.json({ status: "done", summary: previous } satisfies SummaryAnswer)
    }
    if ((await readSessionAttempts(sql, auth.userId, input.sessionId)).attempts.length === 0) {
      return failure("nothing answered", 409)
    }
    if (!(await claimSummary(sql, auth.userId, input.sessionId))) {
      return Response.json({ status: "pending" } satisfies SummaryAnswer)
    }
    session = await readSessionAttempts(sql, auth.userId, input.sessionId)
    if (!(await chargeModelCall(sql, auth.userId))) {
      await failSummary(sql, auth.userId, input.sessionId)
      if (previous) return Response.json({ status: "done", summary: previous } satisfies SummaryAnswer)
      return failure("fuse", 429)
    }
  } catch (error) {
    console.error("review summary storage:", error)
    return failure("storage unavailable", 503)
  }

  return streamResponse(async send => {
    let result: Awaited<ReturnType<typeof summarizeSession>>
    try {
      result = await summarizeSession(session, text => send({ type: "delta", text }), { sql, userId: auth.userId })
    } catch (error) {
      console.error("review summary model:", error)
      await failSummary(sql, auth.userId, input.sessionId).catch(() => {})
      if (previous) send({ type: "done", payload: { status: "done", summary: previous } satisfies SummaryAnswer })
      else send({ type: "error", failure: "model" })
      return
    }

    try {
      await finishSummary(sql, auth.userId, input.sessionId, result.value)
      send({ type: "done", payload: { status: "done", summary: result.value } satisfies SummaryAnswer })
    } catch (error) {
      console.error("review summary storage:", error)
      send({ type: "error", failure: "storage" })
    }
  })
}
