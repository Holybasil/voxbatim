import { answerStore, putRow } from "@/lib/answer-rows"
import { answerQuestion } from "@/lib/ask-stop"
import { bareExpression, expressionFor, sourcesOf } from "@/lib/card-source"
import { db } from "@/lib/db"
import { loadEpisodeNames } from "@/lib/episode-names"
import { basedOnLabels, relatedRecords } from "@/lib/learner-context"
import {
  HISTORY_TURNS,
  type LearnerInputs,
  chargeModelCall,
  readAnalysis,
  readLearnerInputs,
  readMessages,
  readSavedForSentence,
  refundModelCall,
  sentenceTable,
} from "@/lib/mentor-db"
import { askMentor } from "@/lib/mentor-model"
import { streamResponse } from "@/lib/mentor-stream"
import { utcDay } from "@/lib/model-fuse"
import { requireUser, storageFailure, unavailable } from "@/lib/require-user"
import {
  type Analysis,
  type Expression,
  type MentorMessage,
  draftReply,
  parseAskRequest,
  placeExpressions,
  plannedMismatch,
} from "@/lib/sentence-analysis"
import { refuseNotSetUp } from "@/lib/set-up"

export const runtime = "nodejs"
export const maxDuration = 60

const failure = (error: string, status: number, question?: MentorMessage) =>
  Response.json({ error, ...(question ? { question } : {}) }, { status })

export const POST = async (request: Request) => {
  const startedAt = Date.now()
  const auth = await requireUser(request)
  if (auth instanceof Response) return auth
  const notSetUp = refuseNotSetUp("mentor")
  if (notSetUp) return notSetUp

  let body: unknown = null
  try {
    body = await request.json()
  } catch {}

  const input = parseAskRequest(body)
  if (!input) return failure("unusable payload", 400)

  const ref = { userId: auth.userId, slug: input.slug, sentenceText: input.sentenceText }
  const table = sentenceTable(ref)
  const sql = db()

  let analysis: Analysis
  let history: { role: MentorMessage["role"]; content: string; expressions: Expression[] }[]
  let saved: Expression[]
  let question: MentorMessage
  let related: ReturnType<typeof relatedRecords> = { records: [], labels: new Map() }
  let goal: string | null = null
  const day = utcDay(Date.now())
  let charged = false
  try {
    const [stored, messages, units, learner] = await Promise.all([
      readAnalysis(sql, ref),
      readMessages(sql, ref),
      readSavedForSentence(sql, ref),
      Promise.all([readLearnerInputs(sql, auth.userId), loadEpisodeNames()]).catch(
        (error: unknown): [LearnerInputs, Map<string, string>] | null => {
          console.error("mentor ask learner context:", error)
          return null
        },
      ),
    ])
    if (stored?.status !== "done" || !stored.body) return failure("no analysis yet", 409)
    const placed = placeExpressions(stored.body.expressions, input.sentenceText)
    analysis = { ...stored.body, expressions: placed.map(bareExpression) }
    const sources = sourcesOf(placed, messages)
    saved = units.flatMap(unit => {
      const card = expressionFor(unit, sources)
      return card ? [bareExpression(card)] : []
    })
    history = messages
      .slice(-HISTORY_TURNS)
      .map(({ role, content, expressions }) => ({ role, content, expressions: expressions.map(bareExpression) }))
    if (learner) {
      const [inputs, names] = learner
      goal = inputs.goal
      related = relatedRecords(
        { slug: input.slug, sentence: input.sentenceText, question: input.question, ...inputs },
        names,
      )
    }
    if (!(await chargeModelCall(sql, auth.userId, day))) {
      return failure("fuse", 429)
    }
    charged = true
    const asked = await putRow(sql, table, auth.userId, {
      id: input.id,
      role: "user",
      text: input.question,
      body: null,
    })
    if (!asked) {
      await refundModelCall(sql, auth.userId, day)
      return failure("already asked", 400)
    }
    question = asked
  } catch (error) {
    if (charged) await refundModelCall(sql, auth.userId, day).catch(() => {})
    return unavailable("mentor ask storage", error)
  }

  return streamResponse(async send => {
    try {
      await answerQuestion({
        store: answerStore(sql, table, auth.userId, input.id),
        question,
        ask: async (onText, signal) => {
          const reply = await askMentor(
            {
              sentenceText: input.sentenceText,
              analysis,
              saved,
              related: related.records,
              goal,
              history,
              question: input.question,
            },
            onText,
            { sql, userId: auth.userId, startedAt },
            signal,
          )
          return reply.value
        },
        draft: draftReply,
        settle: reply => {
          const mismatch = plannedMismatch(reply.entries_to_give, reply.expressions, input.sentenceText)
          if (mismatch)
            console.error("ask: entries_to_give and expressions differ", {
              entriesToGive: reply.entries_to_give,
              expressions: reply.expressions.map(expression => expression.surface),
              ...mismatch,
            })
          return {
            text: reply.answer_zh,
            body: { expressions: reply.expressions, basedOn: basedOnLabels(reply.based_on, related.labels) },
          }
        },
        send,
      })
    } catch (error) {
      send({ type: "error", ...(await storageFailure("mentor ask storage", error)), question })
    }
  })
}
