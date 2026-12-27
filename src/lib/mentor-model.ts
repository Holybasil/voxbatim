import Anthropic from "@anthropic-ai/sdk"
import "server-only"

import { type JsonSchema, analyzeMessage } from "../../shared/sentence-analysis.ts"
import { UNSEEN } from "./ask-stop"
import type { Sql } from "./db"
import { recordModelUsage } from "./mentor-db"
import {
  CHAT_SCHEMA,
  CHAT_SYSTEM,
  type ChatReply,
  PRACTICE_SCHEMA,
  PRACTICE_SYSTEM,
  type PracticeReply,
  chatMessage,
  isChatReply,
  isPracticeReply,
  practiceMessage,
} from "./mentor-panel-prompts"
import { ANALYZE_SYSTEM, ASK_SYSTEM, GRADE_SYSTEM, MENTOR_MODEL, SENSE_SYSTEM, SUMMARY_SYSTEM } from "./mentor-prompts"
import { ModelNotSetUp } from "./model-cause"
import { type ModelKind, type UsageRow, failedUsageRow, usageRow } from "./model-usage"
import { parsePartialJson } from "./partial-json"
import { draftPracticeReply } from "./practice-flow"
import {
  GRADE_SCHEMA,
  type Grading,
  SENSE_SCHEMA,
  SUMMARY_SCHEMA,
  type SenseAnswer,
  type Summary,
  gradeMessage,
  isGrading,
  isSenseAnswer,
  isSummary,
  senseMessage,
  summaryMessage,
} from "./review-grade"
import {
  ANALYZE_MODEL_SCHEMA,
  ASK_SCHEMA,
  type AskReply,
  type ModelAnalysis,
  askMessage,
  draftAnalysis,
  draftReply,
  isAskReply,
  isModelAnalysis,
} from "./sentence-analysis"

export class ModelFailure extends Error {}

interface Meter {
  sql: Sql
  userId: string
  startedAt?: number
}

const record = async (meter: Meter, row: UsageRow) => {
  try {
    await recordModelUsage(meter.sql, meter.userId, row)
  } catch (error) {
    console.error("model usage:", error)
  }
}

const MODEL_DEADLINE_MS = 50_000

const client = () => {
  const apiKey = process.env.ANT_KEY
  if (!apiKey) throw new ModelNotSetUp("ANT_KEY is not set")
  return new Anthropic({ apiKey, maxRetries: 0, timeout: MODEL_DEADLINE_MS })
}

const SONNET = { model: MENTOR_MODEL, thinking: { type: "between_tools" }, effort: "medium" } as const
const HAIKU = { model: "claude-haiku-5-5", effort: "low" } as const

const structured = async <T>({
  kind,
  meter,
  system,
  user,
  schema,
  guard,
  maxTokens,
  settings = SONNET,
  onText,
  shows,
  signal,
  stream = onText !== undefined,
  cacheSystem = false,
}: {
  kind: ModelKind
  meter: Meter
  system: string
  user: string
  schema: JsonSchema
  guard: (value: unknown) => value is T
  maxTokens: number
  settings?: typeof SONNET | typeof HAIKU
  onText?: (delta: string, visible: boolean) => void
  shows?: (text: string) => boolean
  signal?: AbortSignal
  stream?: boolean
  cacheSystem?: boolean
}): Promise<{ value: T; model: string }> => {
  const params = {
    model: settings.model,
    max_tokens: maxTokens,
    system: cacheSystem
      ? [{ type: "text" as const, text: system, cache_control: { type: "ephemeral" as const } }]
      : system,
    ...("thinking" in settings ? { thinking: settings.thinking } : {}),
    output_config: {
      effort: settings.effort,
      format: { type: "json_schema" as const, schema: schema as Record<string, unknown> },
    },
    messages: [{ role: "user" as const, content: user }],
  }
  let response: Anthropic.Message
  const calledAt = Date.now()
  let firstTextMs: number | null = null
  let firstVisibleMs: number | null = null
  let soFar = ""
  const timed = (row: UsageRow): UsageRow => ({
    ...row,
    setupMs: meter.startedAt === undefined ? null : calledAt - meter.startedAt,
    firstTextMs,
    firstVisibleMs: signal?.reason === UNSEEN ? null : firstVisibleMs,
  })
  if (stream) {
    const deadline = AbortSignal.timeout(MODEL_DEADLINE_MS)
    const running = client()
      .messages.stream(params, { signal: signal ? AbortSignal.any([signal, deadline]) : deadline })
      .on("text", delta => {
        firstTextMs ??= Date.now() - calledAt
        if (firstVisibleMs === null && shows) {
          soFar += delta
          if (shows(soFar)) firstVisibleMs = Date.now() - calledAt
        }
        onText?.(delta, firstVisibleMs !== null)
      })
    try {
      response = await running.finalMessage()
    } catch (error) {
      const partial = running.currentMessage
      if (partial) await record(meter, timed(failedUsageRow(kind, partial, signal?.aborted)))
      throw error
    }
  } else response = await client().messages.create(params)
  await record(meter, timed(usageRow(kind, response)))
  if (response.stop_reason !== "end_turn") throw new ModelFailure(`stopped: ${response.stop_reason}`)
  const text = response.content.flatMap(block => (block.type === "text" ? [block.text] : [])).join("")
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    throw new ModelFailure("answer is not JSON")
  }
  if (!guard(value)) throw new ModelFailure("answer does not match the schema")
  return { value, model: response.model }
}

export const analyzeSentence = (
  input: Parameters<typeof analyzeMessage>[0],
  onText: (delta: string) => void,
  meter: Meter,
) =>
  structured<ModelAnalysis>({
    kind: "analysis",
    meter,
    system: ANALYZE_SYSTEM,
    user: analyzeMessage(input),
    schema: ANALYZE_MODEL_SCHEMA,
    guard: isModelAnalysis,
    maxTokens: 6000,
    onText,
    shows: text => (draftAnalysis(parsePartialJson(text), input.sentenceText)?.meaning_zh ?? "") !== "",
    cacheSystem: true,
  })

export const askMentor = (
  input: Parameters<typeof askMessage>[0],
  onText: (delta: string, visible: boolean) => void,
  meter: Meter,
  signal?: AbortSignal,
) =>
  structured<AskReply>({
    kind: "ask",
    meter,
    system: ASK_SYSTEM,
    user: askMessage(input),
    schema: ASK_SCHEMA,
    guard: isAskReply,
    maxTokens: 4000,
    onText,
    shows: text => draftReply(parsePartialJson(text)) !== "",
    signal,
    cacheSystem: true,
  })

interface Streaming {
  onText?: (delta: string, visible: boolean) => void
  signal?: AbortSignal
}

export const answerInPractice = (
  input: Parameters<typeof practiceMessage>[0],
  meter: Meter,
  { onText, signal }: Streaming = {},
) =>
  structured<PracticeReply>({
    kind: "practice",
    meter,
    system: PRACTICE_SYSTEM,
    user: practiceMessage(input),
    schema: PRACTICE_SCHEMA,
    guard: isPracticeReply,
    maxTokens: 3000,
    stream: true,
    onText,
    shows: text => draftPracticeReply(parsePartialJson(text)) !== "",
    signal,
  })

export const answerInChat = (
  input: Parameters<typeof chatMessage>[0],
  meter: Meter,
  { onText, signal }: Streaming = {},
) =>
  structured<ChatReply>({
    kind: "chat",
    meter,
    system: CHAT_SYSTEM,
    user: chatMessage(input),
    schema: CHAT_SCHEMA,
    guard: isChatReply,
    maxTokens: 4000,
    stream: true,
    onText,
    shows: text => draftReply(parsePartialJson(text)) !== "",
    signal,
    cacheSystem: true,
  })

export const gradeTranslation = (
  input: Parameters<typeof gradeMessage>[0],
  onText: (delta: string) => void,
  meter: Meter,
) =>
  structured<Grading>({
    kind: "grade",
    meter,
    system: GRADE_SYSTEM,
    user: gradeMessage(input),
    schema: GRADE_SCHEMA,
    guard: isGrading,
    maxTokens: 4000,
    onText,
    cacheSystem: true,
  })

export const judgeSense = (input: Parameters<typeof senseMessage>[0], meter: Meter) =>
  structured<SenseAnswer>({
    kind: "sense",
    meter,
    system: SENSE_SYSTEM,
    user: senseMessage(input),
    schema: SENSE_SCHEMA,
    guard: isSenseAnswer,
    maxTokens: 1000,
    settings: HAIKU,
  })

export const summarizeSession = (
  input: Parameters<typeof summaryMessage>[0],
  onText: (delta: string) => void,
  meter: Meter,
) =>
  structured<Summary>({
    kind: "summary",
    meter,
    system: SUMMARY_SYSTEM,
    user: summaryMessage(input),
    schema: SUMMARY_SCHEMA,
    guard: isSummary,
    maxTokens: 4000,
    onText,
  })
