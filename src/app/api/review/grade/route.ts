import { type Sql, db } from "@/lib/db"
import { loadLibrary } from "@/lib/library-files"
import { chargeModelCall } from "@/lib/mentor-db"
import { gradeTranslation } from "@/lib/mentor-model"
import { streamResponse } from "@/lib/mentor-stream"
import { modelCauseOf } from "@/lib/model-cause"
import { failure, requireUser } from "@/lib/require-user"
import type { GradeAnswer } from "@/lib/review-api"
import { claimGrade, failGrade, finishGrade, gradingOf, readAttempt, readCardUnits, readOwnUnit } from "@/lib/review-db"
import { type GradeRequest, parseGradeRequest } from "@/lib/review-grade"
import { refuseNotSetUp } from "@/lib/set-up"

import { latestContent } from "../../../../../shared/review.ts"

export const runtime = "nodejs"
export const maxDuration = 60

const verifiedSentence = async (sql: Sql, userId: string, input: GradeRequest) => {
  if (input.source === "own") {
    const unit = await readOwnUnit(sql, userId, input.unitId as string)
    if (
      !unit ||
      unit.slug !== input.slug ||
      unit.sentenceText !== input.sentenceText ||
      unit.lemmaKey !== input.lemmaKey ||
      unit.senseNo !== input.senseNo ||
      !unit.selectedText
    ) {
      return null
    }
    return {
      span: unit.selectedText,
      referenceZh: unit.sentenceZh ?? (await loadLibrary()).translationOf(unit.slug, unit.sentenceText),
    }
  }
  if (input.source === "library") {
    const library = await loadLibrary()
    const slug = input.slug as string
    if (
      !library.sentenceExists(slug, input.sentenceText) ||
      input.span === "" ||
      !input.sentenceText.includes(input.span)
    ) {
      return null
    }
    return { span: input.span, referenceZh: library.translationOf(slug, input.sentenceText) }
  }
  return null
}

export const POST = async (request: Request) => {
  const auth = await requireUser(request)
  if (auth instanceof Response) return auth
  const notSetUp = refuseNotSetUp("mentor")
  if (notSetUp) return notSetUp

  const input = parseGradeRequest(await request.json().catch(() => null))
  if (!input) return failure("unusable payload", 400)

  const sql = db()
  let claim: NonNullable<Awaited<ReturnType<typeof claimGrade>>>
  let lemma: string
  let senseZh: string
  try {
    const existing = await readAttempt(sql, auth.userId, input.attemptId)
    if (existing) {
      if (existing.applied || existing.kind !== "translate") return failure("applied", 409)
      if (existing.lemmaKey !== input.lemmaKey || existing.senseNo !== input.senseNo) return failure("mismatch", 409)
      const grading = gradingOf(existing)
      if (grading) return Response.json({ status: "done", attemptId: existing.id, grading } satisfies GradeAnswer)
      if (existing.sentenceText === "") return failure("sentence not ready", 409)
    }

    const units = await readCardUnits(sql, auth.userId, input.lemmaKey, input.senseNo)
    const latest = units[units.length - 1]
    if (!latest) return failure("expression not saved", 409)
    lemma = latest.lemmaDisplay ?? input.lemmaKey
    senseZh = latestContent(units)?.senseZh ?? ""

    let verified: { span: string; referenceZh: string | null } | null
    if (existing) verified = { span: existing.span ?? "", referenceZh: existing.referenceZh }
    else if (input.source === "generated") return failure("sentence not ready", 409)
    else verified = await verifiedSentence(sql, auth.userId, input)
    if (!verified) return failure("sentence not found", 409)

    const claimed = await claimGrade(sql, auth.userId, { ...input, ...verified })
    if (!claimed) {
      const now = await readAttempt(sql, auth.userId, input.attemptId)
      const grading = now ? gradingOf(now) : null
      if (grading) return Response.json({ status: "done", attemptId: input.attemptId, grading } satisfies GradeAnswer)
      if (now?.gradeStatus === "pending") return Response.json({ status: "pending" } satisfies GradeAnswer)
      return failure("applied", 409)
    }
    claim = claimed
    if (!(await chargeModelCall(sql, auth.userId))) {
      await failGrade(sql, auth.userId, input.attemptId)
      return failure("fuse", 429)
    }
  } catch (error) {
    console.error("review grade storage:", error)
    return failure("storage unavailable", 503)
  }

  return streamResponse(async send => {
    let result: Awaited<ReturnType<typeof gradeTranslation>>
    try {
      result = await gradeTranslation(
        {
          sentence: claim.sentenceText,
          span: claim.span ?? "",
          lemma,
          senseZh,
          reference: claim.referenceZh,
          answer: claim.answer ?? input.answer,
        },
        text => send({ type: "delta", text }),
        { sql, userId: auth.userId },
      )
    } catch (error) {
      console.error("review grade model:", error)
      await failGrade(sql, auth.userId, input.attemptId).catch(() => {})
      const cause = modelCauseOf(error)
      send({ type: "error", failure: "model", ...(cause ? { cause } : {}) })
      return
    }

    try {
      await finishGrade(sql, auth.userId, input.attemptId, result.value)
      send({
        type: "done",
        payload: { status: "done", attemptId: input.attemptId, grading: result.value } satisfies GradeAnswer,
      })
    } catch (error) {
      console.error("review grade storage:", error)
      send({ type: "error", failure: "storage" })
    }
  })
}
