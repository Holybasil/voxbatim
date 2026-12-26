import { gradeCloze } from "@/lib/cloze"
import { type Sql, db } from "@/lib/db"
import { scheduleNext } from "@/lib/fsrs-card"
import { loadLibrary } from "@/lib/library-files"
import { failure, requireUser, unavailable } from "@/lib/require-user"
import type { AnswerResult } from "@/lib/review-api"
import {
  type AttemptRow,
  applyAnswer,
  insertClozeAttempt,
  readAttempt,
  readCard,
  readCardUnits,
  readOwnUnit,
} from "@/lib/review-db"
import { type AnswerRequest, type ClozeFeedback, defaultGrade, parseAnswerRequest } from "@/lib/review-grade"
import { cardKey } from "@/lib/review-plan"

import { clozeParts, formsOf } from "../../../../../shared/review.ts"

export const runtime = "nodejs"
export const maxDuration = 60

const appliedState = async (sql: Sql, userId: string, attempt: AttemptRow) => {
  const card = await readCard(sql, userId, attempt.lemmaKey, attempt.senseNo)
  if (!card) return failure("card missing", 409)
  return Response.json({
    status: "applied",
    card: {
      key: cardKey(attempt.lemmaKey, attempt.senseNo),
      state: card.state,
      due: card.due.toISOString(),
      suspended: card.suspended,
      rowVersion: card.rowVersion,
    },
  } satisfies AnswerResult)
}

const recordCloze = async (sql: Sql, userId: string, input: AnswerRequest) => {
  const cloze = input.cloze!
  if (cloze.source === "own") {
    const unit = await readOwnUnit(sql, userId, cloze.unitId as string)
    if (
      !unit ||
      unit.slug !== cloze.slug ||
      unit.sentenceText !== cloze.sentenceText ||
      unit.lemmaKey !== input.lemmaKey
    ) {
      return false
    }
  } else {
    const library = await loadLibrary()
    if (!library.sentenceExists(cloze.slug as string, cloze.sentenceText)) return false
  }
  const units = await readCardUnits(sql, userId, input.lemmaKey, input.senseNo)
  if (units.length === 0) return false
  const forms = formsOf(units)
  const parts = clozeParts(cloze.sentenceText, cloze.span, forms)
  if (!parts) return false
  const result = gradeCloze(cloze.answers, parts, forms)
  const feedback: ClozeFeedback = {
    kind: "cloze",
    answers: cloze.answers,
    expected: parts.flatMap(part => (part.blank ? [part.text] : [])),
    outcomes: result.outcomes,
  }
  await insertClozeAttempt(sql, userId, {
    ...cloze,
    attemptId: input.attemptId,
    sessionId: input.sessionId,
    lemmaKey: input.lemmaKey,
    senseNo: input.senseNo,
    answer: cloze.answers.join(" … "),
    machineGrade: result.grade,
    feedback,
    replays: input.replays,
  })
  return true
}

export const POST = async (request: Request) => {
  const auth = await requireUser(request)
  if (auth instanceof Response) return auth

  const input = parseAnswerRequest(await request.json().catch(() => null))
  if (!input) return failure("unusable payload", 400)

  const sql = db()
  try {
    let attempt = await readAttempt(sql, auth.userId, input.attemptId)
    if (attempt?.applied) return appliedState(sql, auth.userId, attempt)

    if (input.cloze) {
      if (attempt && attempt.kind !== "cloze") return failure("not a cloze", 409)
      if (!attempt) {
        if (!(await recordCloze(sql, auth.userId, input))) return failure("sentence not found", 409)
        attempt = await readAttempt(sql, auth.userId, input.attemptId)
        if (!attempt) return unavailable("review answer", null)
        if (attempt.applied) return appliedState(sql, auth.userId, attempt)
      }
      if (input.gradeBy === "mentor") return failure("unusable payload", 400)
      if (input.gradeBy === "machine" && input.grade !== attempt.mentorGrade) return failure("grade mismatch", 400)
    } else {
      if (!attempt || attempt.kind !== "translate" || attempt.gradeStatus !== "done" || attempt.mentorGrade === null) {
        return failure("not graded", 409)
      }
      if (input.gradeBy === "machine") return failure("unusable payload", 400)
      const base = attempt.mentorGrade as 1 | 2 | 3
      if (input.gradeBy === "mentor" && input.grade !== defaultGrade(base, attempt.textShown)) {
        return failure("grade mismatch", 400)
      }
    }

    if (attempt.lemmaKey !== input.lemmaKey || attempt.senseNo !== input.senseNo) return failure("mismatch", 409)

    const card = await readCard(sql, auth.userId, attempt.lemmaKey, attempt.senseNo)
    if ((card?.rowVersion ?? 0) !== input.rowVersion || card?.suspended) return failure("card changed", 409)
    if (!card && (await readCardUnits(sql, auth.userId, attempt.lemmaKey, attempt.senseNo)).length === 0) {
      return failure("card changed", 409)
    }

    const next = await scheduleNext(card?.card ?? null, input.grade, new Date())
    const applied = await applyAnswer(sql, auth.userId, {
      attemptId: attempt.id,
      newCard: card ? null : { lemmaKey: attempt.lemmaKey, senseNo: attempt.senseNo },
      rowVersion: card?.rowVersion ?? 0,
      next,
      grade: input.grade,
      gradeBy: input.gradeBy,
      textShown: attempt.textShown || input.textShown,
      replays: input.replays,
      intervalBefore: card?.card?.scheduledDays ?? 0,
    })
    if (!applied) {
      const now = await readAttempt(sql, auth.userId, input.attemptId)
      if (now?.applied) return appliedState(sql, auth.userId, now)
      return failure("card changed", 409)
    }
    return Response.json({
      status: "applied",
      card: { key: cardKey(attempt.lemmaKey, attempt.senseNo), ...applied },
    } satisfies AnswerResult)
  } catch (error) {
    return unavailable("review answer", error)
  }
}
