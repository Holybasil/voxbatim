import { queryOptions, skipToken, useMutation, useMutationState, useQuery } from "@tanstack/react-query"

import { useSyncExternalStore } from "react"

import { markPaused, markReachable } from "@/stores/notices"

import { isPausedDay, pausedUntilOf } from "./db-paused"
import { STREAM_TYPE, readStream } from "./mentor-stream"
import type { ModelCause } from "./model-cause"
import { notSetUpOf } from "./not-set-up"
import { json, recheckSession } from "./pull"
import { getQueryClient } from "./query-client"
import type { AnalysisAnswer, AnalysisRequest, AskRequest, MentorMessage } from "./sentence-analysis"

export type MentorFailure =
  "signed-out" | "fuse" | "not-set-up" | "changed" | "model" | "storage" | "paused" | "no-analysis" | "unreachable"

export class MentorError extends Error {
  readonly failure: MentorFailure
  readonly question: MentorMessage | null
  readonly modelCause: ModelCause | null
  readonly threw: boolean
  readonly until: string | null

  constructor(
    failure: MentorFailure,
    question: MentorMessage | null = null,
    modelCause: ModelCause | null = null,
    threw = false,
    until: string | null = null,
  ) {
    super(failure)
    this.failure = failure
    this.question = question
    this.modelCause = modelCause
    this.threw = threw
    this.until = until
  }
}

const FAILURE_BY_STATUS: Record<number, MentorFailure> = {
  401: "signed-out",
  409: "no-analysis",
  429: "fuse",
  502: "model",
  503: "storage",
}

const isMessage = (value: unknown): value is MentorMessage => {
  if (typeof value !== "object" || value === null) return false
  const message = value as Record<string, unknown>
  return (
    typeof message.id === "string" &&
    (message.role === "user" || message.role === "assistant") &&
    typeof message.content === "string" &&
    Array.isArray(message.expressions) &&
    typeof message.createdAt === "string"
  )
}

const isAnswer = (value: unknown): value is AnalysisAnswer => {
  if (typeof value !== "object" || value === null) return false
  const answer = value as Record<string, unknown>
  if (answer.status === "pending") return true
  if (answer.status !== "done") return false
  const analysis = answer.analysis as Record<string, unknown> | null
  return (
    typeof analysis === "object" &&
    analysis !== null &&
    typeof analysis.meaning_zh === "string" &&
    Array.isArray(analysis.expressions) &&
    Array.isArray(analysis.grammar) &&
    Array.isArray(analysis.confusables) &&
    Array.isArray(answer.messages) &&
    answer.messages.every(isMessage)
  )
}

const drafts = new Map<string, string>()
const draftListeners = new Set<() => void>()

const writeDraft = (key: string, text: string) => {
  drafts.set(key, text)
  for (const listener of draftListeners) listener()
}

const subscribeDrafts = (listener: () => void) => {
  draftListeners.add(listener)
  return () => {
    draftListeners.delete(listener)
  }
}

export const useDraft = (key: string) =>
  useSyncExternalStore(
    subscribeDrafts,
    () => drafts.get(key) ?? "",
    () => "",
  )

export const post = async (endpoint: string, body: unknown, draftKey: string): Promise<unknown> => {
  writeDraft(draftKey, "")
  let response: Response
  try {
    response = await fetch(endpoint, json("POST", body))
  } catch {
    throw new MentorError("unreachable", null, null, true)
  }
  if (response.ok && response.body && response.headers.get("content-type")?.startsWith(STREAM_TYPE)) {
    let last: Awaited<ReturnType<typeof readStream>>
    try {
      last = await readStream(response.body.pipeThrough(new TextDecoderStream()), text => writeDraft(draftKey, text))
    } catch {
      throw new MentorError("unreachable")
    }
    if (last?.type === "done") {
      markReachable()
      return last.payload
    }
    const question = last?.question
    const until = last?.failure === "paused" && isPausedDay(last.until) ? last.until : null
    if (until) markPaused(until)
    throw new MentorError(
      last?.failure === "paused" && !until ? "storage" : (last?.failure ?? "unreachable"),
      isMessage(question) ? question : null,
      last?.type === "error" ? (last.cause ?? null) : null,
      false,
      until,
    )
  }
  let payload: unknown = null
  try {
    payload = await response.json()
  } catch {}
  if (!response.ok) {
    const { question, error } = (payload ?? {}) as { question?: unknown; error?: unknown }
    if (response.status === 401) recheckSession()
    const until = response.status === 503 ? pausedUntilOf(payload) : null
    if (until) {
      markPaused(until)
      throw new MentorError("paused", isMessage(question) ? question : null, null, false, until)
    }
    const failure = notSetUpOf(response.status, payload)
      ? "not-set-up"
      : response.status === 400 && error === "unknown sentence"
        ? "changed"
        : FAILURE_BY_STATUS[response.status]
    throw new MentorError(failure ?? "unreachable", isMessage(question) ? question : null)
  }
  markReachable()
  return payload
}

export const failureOf = (error: unknown): MentorFailure =>
  error instanceof MentorError ? error.failure : "unreachable"

export const analysisKey = (slug: string, sentenceText: string) => ["mentor", "analysis", slug, sentenceText] as const

const analysisDraftKey = (slug: string, sentenceText: string) => JSON.stringify(analysisKey(slug, sentenceText))
const askKey = (slug: string, sentenceText: string) => ["mentor", "ask", slug, sentenceText] as const

const askDraftKey = (slug: string, sentenceText: string) => JSON.stringify(askKey(slug, sentenceText))

export const useAnalysisDraft = (slug: string, sentenceText: string) => useDraft(analysisDraftKey(slug, sentenceText))
export const useAskDraft = (slug: string, sentenceText: string) => useDraft(askDraftKey(slug, sentenceText))

const PENDING_POLL_MS = 2000

const generated = new Set<string>()

export const wasGenerated = (slug: string, sentenceText: string) => generated.has(analysisDraftKey(slug, sentenceText))

const fetchAnalysis = async (request: AnalysisRequest) => {
  const draftKey = analysisDraftKey(request.slug, request.sentenceText)
  const answer = await post("/api/mentor/analysis", request, draftKey)
  if (!isAnswer(answer)) throw new MentorError("unreachable")
  if (answer.status === "pending" || drafts.get(draftKey)) generated.add(draftKey)
  return answer
}

export const analysisQuery = (request: AnalysisRequest | null) =>
  queryOptions({
    queryKey: analysisKey(request?.slug ?? "", request?.sentenceText ?? ""),
    queryFn: request ? () => fetchAnalysis(request) : skipToken,
    staleTime: Infinity,
    refetchInterval: query => (query.state.data?.status === "pending" ? PENDING_POLL_MS : false),
  })

export const useAnalysis = (request: AnalysisRequest | null) => useQuery(analysisQuery(request))

const appendMessages = (request: AskRequest, messages: MentorMessage[]) =>
  getQueryClient().setQueryData<AnalysisAnswer>(analysisKey(request.slug, request.sentenceText), answer =>
    answer?.status === "done" ? { ...answer, messages: [...answer.messages, ...messages] } : answer,
  )

export const useAsk = (slug: string, sentenceText: string) =>
  useMutation({
    mutationKey: askKey(slug, sentenceText),
    mutationFn: async (request: AskRequest) => {
      const reply = (await post("/api/mentor/ask", request, askDraftKey(request.slug, request.sentenceText))) as {
        messages?: unknown
      }
      const messages = Array.isArray(reply?.messages) ? reply.messages.filter(isMessage) : []
      if (messages.length === 0) throw new MentorError("unreachable")
      return messages
    },
    onSuccess: (messages, request) => appendMessages(request, messages),
    onError: (error, request) => {
      if (error instanceof MentorError && error.question) appendMessages(request, [error.question])
    },
  })

export const usePendingQuestion = (slug: string, sentenceText: string) =>
  useMutationState({
    filters: { mutationKey: askKey(slug, sentenceText), exact: true, status: "pending" },
    select: mutation => (mutation.state.variables as AskRequest).question,
  }).at(-1) ?? null
