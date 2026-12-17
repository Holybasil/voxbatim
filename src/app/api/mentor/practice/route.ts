import { type Sql, db } from "@/lib/db"
import { chargeModelCall } from "@/lib/mentor-db"
import { answerInPractice } from "@/lib/mentor-model"
import { WEAKNESS_NAMES } from "@/lib/mentor-overview"
import {
  answeredQuestions,
  endPracticeSession,
  insertChat,
  isOpenPracticeSession,
  openPracticeSession,
  readLesson,
  readLessonFor,
  readSessionTurns,
  recordAttempt,
} from "@/lib/mentor-session-db"
import { streamResponse } from "@/lib/mentor-stream"
import { gradePractice, isChoice, nextQuestion, parsePracticeRequest, publicQuestion } from "@/lib/practice-flow"
import { failure, requireUser } from "@/lib/require-user"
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
    try {
      if (!(await isOpenPracticeSession(sql, userId, input.sessionId))) return failure("session closed", 409)
      if (!(await chargeModelCall(sql, userId))) return failure("fuse", 429)
      const lesson = input.lessonId ? await readLesson(sql, userId, input.lessonId) : null
      context = {
        item: input.item,
        lesson: lesson?.body ?? null,
        openQuestionId: input.questionId,
        attempts: await readSessionTurns(sql, userId, input.sessionId),
        message: input.text,
      }
      await insertChat(sql, { userId, sessionId: input.sessionId, role: "user", body: { text: input.text } })
    } catch (error) {
      console.error("mentor practice storage:", error)
      return failure("storage unavailable", 503)
    }

    return streamResponse(async send => {
      let reply: Awaited<ReturnType<typeof answerInPractice>>
      try {
        reply = await answerInPractice(context, { sql, userId })
      } catch (error) {
        console.error("mentor practice model:", error)
        send({ type: "error", failure: "model" })
        return
      }
      const outOfScope = reply.value.out_of_scope
      const text = outOfScope ? "" : reply.value.reply_zh
      try {
        await insertChat(sql, { userId, sessionId: input.sessionId, role: "mentor", body: { text, outOfScope } })
      } catch (error) {
        console.error("mentor practice storage:", error)
      }
      send({ type: "done", payload: { reply: text, outOfScope } })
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
    console.error("mentor practice storage:", error)
    return failure("storage unavailable", 503)
  }
}
