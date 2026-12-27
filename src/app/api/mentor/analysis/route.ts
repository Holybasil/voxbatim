import { db } from "@/lib/db"
import { explainContext } from "@/lib/explain-context"
import { type LearnerContext, basedOnLabels, buildLearnerContext } from "@/lib/learner-context"
import { loadLibrary } from "@/lib/library-files"
import {
  chargeModelCall,
  claimAnalysis,
  failAnalysis,
  finishAnalysis,
  readAnalysis,
  readLearnerInputs,
  readMessages,
  readPassedOver,
  refundModelCall,
  restoreUnreadableAnalysis,
} from "@/lib/mentor-db"
import { analyzeSentence } from "@/lib/mentor-model"
import { streamResponse } from "@/lib/mentor-stream"
import { utcDay } from "@/lib/model-fuse"
import { failure, requireUser, storageFailure, unavailable } from "@/lib/require-user"
import {
  type Analysis,
  type AnalysisAnswer,
  parseAnalysisRequest,
  placeExpressions,
  splitModelAnalysis,
} from "@/lib/sentence-analysis"
import { refuseNotSetUp } from "@/lib/set-up"

export const runtime = "nodejs"
export const maxDuration = 60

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

  const claimed = parseAnalysisRequest(body)
  if (!claimed) return failure("unusable payload", 400)

  let input: typeof claimed
  try {
    const library = await loadLibrary()
    const context = explainContext(library.linesOf(claimed.slug), claimed.sentenceText, claimed)
    const episodeName = library.episodeName(claimed.slug)
    if (!context || episodeName === null) return failure("unknown sentence", 400)
    input = { slug: claimed.slug, sentenceText: claimed.sentenceText, episodeName, ...context }
  } catch (error) {
    console.error("mentor analysis library:", error)
    return failure("library unavailable", 503)
  }

  const ref = { userId: auth.userId, slug: input.slug, sentenceText: input.sentenceText }
  const sql = db()

  const answerFor = async (analysis: Analysis): Promise<AnalysisAnswer> => ({
    status: "done",
    analysis: { ...analysis, expressions: placeExpressions(analysis.expressions, input.sentenceText) },
    messages: await readMessages(sql, ref),
  })

  const day = utcDay(Date.now())
  let unreadable: unknown = undefined
  const giveUp = () =>
    unreadable === undefined ? failAnalysis(sql, ref) : restoreUnreadableAnalysis(sql, ref, unreadable)
  let charged = false
  try {
    const stored = await readAnalysis(sql, ref)
    if (stored?.status === "done" && stored.body) return Response.json(await answerFor(stored.body))
    if (stored?.status === "done") unreadable = stored.rawBody
    if (!(await claimAnalysis(sql, ref, unreadable))) {
      return Response.json({ status: "pending" } satisfies AnalysisAnswer)
    }
    if (!(await chargeModelCall(sql, auth.userId, day))) {
      await giveUp()
      return failure("fuse", 429)
    }
    charged = true
  } catch (error) {
    return unavailable("mentor analysis storage", error)
  }

  let learner: LearnerContext | null = null
  try {
    const [inputs, passedOver] = await Promise.all([
      readLearnerInputs(sql, auth.userId),
      readPassedOver(sql, auth.userId).catch((error: unknown) => {
        console.error("mentor analysis passed over:", error)
        return []
      }),
    ])
    learner = buildLearnerContext({ sentence: input.sentenceText, ...inputs, passedOver })
  } catch (error) {
    console.error("mentor analysis learner context:", error)
  }

  return streamResponse(async send => {
    let result: Awaited<ReturnType<typeof analyzeSentence>>
    let streamed = false
    try {
      result = await analyzeSentence(
        { ...input, learner: learner?.block ?? null },
        text => {
          streamed = true
          send({ type: "delta", text })
        },
        { sql, userId: auth.userId, startedAt },
      )
    } catch (error) {
      console.error("mentor analysis model:", error)
      await giveUp().catch(() => {})
      if (charged && !streamed) await refundModelCall(sql, auth.userId, day).catch(() => {})
      send({ type: "error", failure: "model" })
      return
    }

    const { analysis, basedOn } = splitModelAnalysis(result.value)
    try {
      await finishAnalysis(sql, ref, analysis, result.model, learner ? basedOnLabels(basedOn, learner.labels) : [])
      send({ type: "done", payload: await answerFor(analysis) })
    } catch (error) {
      send({ type: "error", ...(await storageFailure("mentor analysis storage", error)) })
    }
  })
}
