import { bareExpression, expressionFor, sourcesOf } from "@/lib/card-source"
import { db } from "@/lib/db"
import { loadEpisodeNames } from "@/lib/episode-names"
import { relatedRecords } from "@/lib/learner-context"
import {
  HISTORY_TURNS,
  chargeModelCall,
  insertMessage,
  readAnalysis,
  readLearnerInputs,
  readMessages,
  readSavedForSentence,
  refundModelCall,
} from "@/lib/mentor-db"
import { askMentor } from "@/lib/mentor-model"
import { streamResponse } from "@/lib/mentor-stream"
import { utcDay } from "@/lib/model-fuse"
import { requireUser } from "@/lib/require-user"
import {
  type Analysis,
  type Expression,
  type MentorMessage,
  parseAskRequest,
  placeExpressions,
} from "@/lib/sentence-analysis"
import { refuseNotSetUp } from "@/lib/set-up"

export const runtime = "nodejs"
export const maxDuration = 60

const failure = (error: string, status: number, question?: MentorMessage) =>
  Response.json({ error, ...(question ? { question } : {}) }, { status })

export const POST = async (request: Request) => {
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
    const stored = await readAnalysis(sql, ref)
    if (stored?.status !== "done" || !stored.body) return failure("no analysis yet", 409)
    const messages = await readMessages(sql, ref)
    const placed = placeExpressions(stored.body.expressions, input.sentenceText)
    analysis = { ...stored.body, expressions: placed.map(bareExpression) }
    const sources = sourcesOf(placed, messages)
    saved = (await readSavedForSentence(sql, ref)).flatMap(unit => {
      const card = expressionFor(unit, sources)
      return card ? [bareExpression(card)] : []
    })
    history = messages
      .slice(-HISTORY_TURNS)
      .map(({ role, content, expressions }) => ({ role, content, expressions: expressions.map(bareExpression) }))
    try {
      const [inputs, names] = await Promise.all([readLearnerInputs(sql, auth.userId), loadEpisodeNames()])
      goal = inputs.goal
      related = relatedRecords({ slug: input.slug, sentence: input.sentenceText, ...inputs }, names)
    } catch (error) {
      console.error("mentor ask learner context:", error)
    }
    if (!(await chargeModelCall(sql, auth.userId, day))) {
      return failure("fuse", 429)
    }
    charged = true
    question = await insertMessage(sql, ref, { role: "user", content: input.question, body: null })
  } catch (error) {
    if (charged) await refundModelCall(sql, auth.userId, day).catch(() => {})
    console.error("mentor ask storage:", error)
    return failure("storage unavailable", 503)
  }

  return streamResponse(async send => {
    let reply: Awaited<ReturnType<typeof askMentor>>
    let streamed = false
    try {
      reply = await askMentor(
        {
          sentenceText: input.sentenceText,
          analysis,
          saved,
          related: related.records,
          goal,
          history,
          question: input.question,
        },
        text => {
          streamed = true
          send({ type: "delta", text })
        },
        { sql, userId: auth.userId },
      )
    } catch (error) {
      console.error("mentor ask model:", error)
      if (!streamed) await refundModelCall(sql, auth.userId, day).catch(() => {})
      send({ type: "error", failure: "model", question })
      return
    }

    try {
      const answer = await insertMessage(sql, ref, {
        role: "assistant",
        content: reply.value.answer_zh,
        body: {
          expressions: reply.value.expressions,
          basedOn: [...new Set(reply.value.based_on.flatMap(id => related.labels.get(id) ?? []))].slice(0, 4),
        },
      })
      send({ type: "done", payload: { messages: [question, answer] } })
    } catch (error) {
      console.error("mentor ask storage:", error)
      send({ type: "error", failure: "storage", question })
    }
  })
}
