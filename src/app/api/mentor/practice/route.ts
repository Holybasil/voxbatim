import { answerStore, putRow } from "@/lib/answer-rows"
import { answerQuestion } from "@/lib/ask-stop"
import { type Sql, db } from "@/lib/db"
import { chargeModelCall, refundModelCall } from "@/lib/mentor-db"
import { answerInPractice } from "@/lib/mentor-model"
import { WEAKNESS_NAMES } from "@/lib/mentor-overview"
import type { ChatMessage } from "@/lib/mentor-panel-prompts"
import {
  answeredQuestions,
  chatTable,
  endPracticeSession,
  isOpenPracticeSession,
  openPracticeSession,
  readLesson,
  readLessonFor,
  readSessionTurns,
  recordAttempt,
} from "@/lib/mentor-session-db"
import { streamResponse } from "@/lib/mentor-stream"
import { utcDay } from "@/lib/model-fuse"
import {
  draftPracticeReply,
  gradePractice,
  isChoice,
  nextQuestion,
  parsePracticeRequest,
  publicQuestion,
} from "@/lib/practice-flow"
import { failure, requireUser, storageFailure, unavailable } from "@/lib/require-user"
import { refuseNotSetUp } from "@/lib/set-up"

export const runtime = "nodejs"
export const maxDuration = 60

const itemPayload = async (sql: Sql, userId: string, sessionId: string, overviewId: string, profileId: string) => {
  const lesson = await readLessonFor(sql, userId, overviewId, profileId)
  if (!lesson) return { sessionId, lesson: null, question: null }
  const question = nextQuestion(lesson.body, await answeredQuestions(sql, userId, lesson.id))
  return {
    sessionId,
    lesson: {
      id: lesson.id,
      whyZh: lesson.body.whyZh,
      opening: lesson.body.intro && {
        expression: lesson.body.intro.expression,
        label: lesson.body.intro.weakness ? WEAKNESS_NAMES[lesson.body.intro.weakness] : null,
        noteZh: lesson.body.intro.noteZh,
      },
      examples: lesson.body.examples,
    },
    question: question ? publicQuestion(lesson.id, question) : null,
  }
}

export const POST = async (request: Request) => {
  const auth = await requireUser(request)
  if (auth instanceof Response) return auth
  const { userId } = auth

  const input = parsePracticeRequest(await request.json().catch(() => null))
  if (!input) return failure("unusable payload", 400)
  const sql = db()

  if (input.action === "ask") {
    const notSetUp = refuseNotSetUp("mentor")
    if (notSetUp) return notSetUp
    let context: Parameters<typeof answerInPractice>[0]
    let question: ChatMessage
    const table = chatTable(input.sessionId)
    const day = utcDay(Date.now())
    let charged = false
    try {
      if (!(await isOpenPracticeSession(sql, userId, input.sessionId))) return failure("session closed", 409)
      if (!(await chargeModelCall(sql, userId, day))) return failure("fuse", 429)
      charged = true
      const lesson = input.lessonId ? await readLesson(sql, userId, input.lessonId) : null
      context = {
        item: input.item,
        lesson: lesson?.body ?? null,
        openQuestionId: input.questionId,
        attempts: await readSessionTurns(sql, userId, input.sessionId),
        message: input.text,
      }
      const asked = await putRow(sql, table, userId, { id: input.id, role: "user", text: input.text, body: null })
      if (!asked) {
        await refundModelCall(sql, userId, day)
        return failure("already asked", 400)
      }
      question = asked
    } catch (error) {
      if (charged) await refundModelCall(sql, userId, day).catch(() => {})
      return unavailable("mentor practice storage", error)
    }

    return streamResponse(async send => {
      try {
        await answerQuestion({
          store: answerStore(sql, table, userId, input.id),
          question,
          ask: async (onText, signal) => (await answerInPractice(context, { sql, userId }, { onText, signal })).value,
          draft: draftPracticeReply,
          settle: reply => ({
            text: reply.out_of_scope ? "" : reply.reply_zh,
            body: { outOfScope: reply.out_of_scope },
          }),
          send,
        })
      } catch (error) {
        send({ type: "error", ...(await storageFailure("mentor practice storage", error)) })
      }
    })
  }

  try {
    switch (input.action) {
      case "start": {
        const sessionId = await openPracticeSession(sql, userId)
        return Response.json(await itemPayload(sql, userId, sessionId, input.overviewId, input.profileId))
      }
      case "item": {
        if (!(await isOpenPracticeSession(sql, userId, input.sessionId))) return failure("session closed", 409)
        return Response.json(await itemPayload(sql, userId, input.sessionId, input.overviewId, input.profileId))
      }
      case "answer": {
        if (!(await isOpenPracticeSession(sql, userId, input.sessionId))) return failure("session closed", 409)
        const lesson = await readLesson(sql, userId, input.lessonId)
        const question = lesson?.body.questions.find(item => item.id === input.questionId)
        if (!lesson || !question) return failure("no such question", 404)
        const fresh = gradePractice(question, input.answer)
        const stored = await recordAttempt(sql, {
          userId,
          sessionId: input.sessionId,
          lessonId: lesson.id,
          questionId: question.id,
          answer: {
            choice: fresh.choice,
            text:
              input.answer.text ??
              (isChoice(question) && fresh.choice !== null ? question.options[fresh.choice] : null),
          },
          correct: fresh.correct,
        })
        const graded = stored ? gradePractice(question, stored) : fresh
        const next = nextQuestion(lesson.body, await answeredQuestions(sql, userId, lesson.id))
        return Response.json({
          correct: graded.correct,
          choice: graded.choice,
          answer: isChoice(question) ? question.answer : null,
          replyZh: graded.replyZh,
          question: next ? publicQuestion(lesson.id, next) : null,
        })
      }
      case "end": {
        await endPracticeSession(sql, userId, input.sessionId)
        return Response.json({ ended: true })
      }
    }
  } catch (error) {
    return unavailable("mentor practice storage", error)
  }
}
