import { queryOptions, skipToken, useMutation, useQuery } from "@tanstack/react-query"

import { useSyncExternalStore } from "react"

import type { Returned } from "./ask-phase"
import { createAskTurns, mergeMessages } from "./ask-turns"
import { MentorError, type MentorFailure, exchange, isMessage } from "./mentor-exchange"
import { getQueryClient } from "./query-client"
import {
  type AnalysisAnswer,
  type AnalysisRequest,
  type AskRequest,
  MAX_STOPPED_LENGTH,
  type MentorMessage,
  type StopRequest,
  draftReply,
} from "./sentence-analysis"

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

export const post = (endpoint: string, body: unknown, draftKey: string) => {
  writeDraft(draftKey, "")
  return exchange(endpoint, body, { onText: text => writeDraft(draftKey, text) })
}

export const analysisKey = (slug: string, sentenceText: string) => ["mentor", "analysis", slug, sentenceText] as const

const analysisDraftKey = (slug: string, sentenceText: string) => JSON.stringify(analysisKey(slug, sentenceText))
const askKey = (slug: string, sentenceText: string) => ["mentor", "ask", slug, sentenceText] as const

export const useAnalysisDraft = (slug: string, sentenceText: string) => useDraft(analysisDraftKey(slug, sentenceText))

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
    queryFn: request
      ? async () => {
          const answer = await fetchAnalysis(request)
          if (answer.status === "done") waitForAnswer(request, answer.messages.at(-1))
          return answer
        }
      : skipToken,
    staleTime: Infinity,
    refetchInterval: query => (query.state.data?.status === "pending" ? PENDING_POLL_MS : false),
  })

export const useAnalysis = (request: AnalysisRequest | null) => useQuery(analysisQuery(request))

const changeMessages = (request: AskRequest, change: (messages: MentorMessage[]) => MentorMessage[]) =>
  getQueryClient().setQueryData<AnalysisAnswer>(analysisKey(request.slug, request.sentenceText), answer =>
    answer?.status === "done" ? { ...answer, messages: change(answer.messages) } : answer,
  )

const turnKey = (slug: string, sentenceText: string) => JSON.stringify(askKey(slug, sentenceText))

const STAYS_FAILED: readonly MentorFailure[] = ["model", "storage", "fuse", "not-set-up"]

const asks = createAskTurns<AskRequest, MentorMessage>({
  keyOf: ({ slug, sentenceText }) => turnKey(slug, sentenceText),
  ask: (request, listening) => exchange("/api/mentor/ask", request, listening),
  stop: ({ id, slug, sentenceText }, text, signal) => {
    const body: StopRequest = { id, slug, sentenceText, text: text.slice(0, MAX_STOPPED_LENGTH) }
    return exchange("/api/mentor/ask/stop", body, { signal })
  },
  draft: draftReply,
  isMessage,
  put: (request, messages) => changeMessages(request, held => mergeMessages(held, messages)),
  drop: request => changeMessages(request, held => held.filter(message => message.id !== request.id)),
  read: async ({ slug, sentenceText }) => {
    const answer = await exchange("/api/mentor/analysis", { slug, sentenceText })
    return isAnswer(answer) && answer.status === "done" ? answer.messages : null
  },
  reload: ({ slug, sentenceText }) => void getQueryClient().resetQueries({ queryKey: analysisKey(slug, sentenceText) }),
  staysFailed: failure => STAYS_FAILED.includes(failure),
})

const waitForAnswer = ({ slug, sentenceText }: AnalysisRequest, last?: MentorMessage) => {
  if (last?.role === "user")
    asks.adopt({ id: last.id, slug, sentenceText, question: last.content }, Date.parse(last.createdAt))
}

export const sendQuestion = asks.send

export const retryQuestion = (slug: string, sentenceText: string) => asks.retry(turnKey(slug, sentenceText))

export const useAsk = (slug: string, sentenceText: string) =>
  useMutation({
    mutationKey: askKey(slug, sentenceText),
    networkMode: "always",
    mutationFn: (request: AskRequest | "retry") =>
      request === "retry" ? retryQuestion(slug, sentenceText) : sendQuestion(request),
  })

export const stopQuestion = (slug: string, sentenceText: string) => asks.stop(turnKey(slug, sentenceText))

export const useStopAsk = (slug: string, sentenceText: string) =>
  useMutation({
    networkMode: "always",
    mutationFn: () => stopQuestion(slug, sentenceText),
  })

export const askTurn = (slug: string, sentenceText: string) => asks.turnAt(turnKey(slug, sentenceText))

export const useAskTurn = (slug: string, sentenceText: string) => asks.useTurn(turnKey(slug, sentenceText))

export const justAnswered = (slug: string, sentenceText: string) => asks.justAnswered(turnKey(slug, sentenceText))

export const takeReturned = (slug: string, sentenceText: string, box: (returned: Returned) => void) =>
  asks.takeReturned(turnKey(slug, sentenceText), box)
