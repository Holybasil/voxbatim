import { queryOptions, skipToken } from "@tanstack/react-query"

import { markPaused, markReachable } from "@/stores/notices"

import { isRecord } from "../../shared/guards.ts"
import { pausedUntilOf } from "./db-paused"
import { localDayKey, startOfLocalDay } from "./finished-grid"
import { MentorError, post } from "./mentor-sync"
import { json, recheckSession, request } from "./pull"
import { getQueryClient } from "./query-client"
import type { AnswerResult, GradeAnswer, StatusResponse, SummaryAnswer, TodayResponse } from "./review-api"
import { type CardRef, type SentenceRef, isGrading, isSummary } from "./review-grade"
import type { DayAnswer } from "./review-history"
import type { Question, SessionItem } from "./review-session"

export interface DayBounds {
  sessionId: string
  dayStart: string
  dayEnd: string
}

export const localDay = (now: Date): DayBounds => {
  const start = startOfLocalDay(now)
  const end = new Date(start)
  end.setDate(end.getDate() + 1)
  return { sessionId: localDayKey(start), dayStart: start.toISOString(), dayEnd: end.toISOString() }
}

export const cardRef = (sessionId: string, item: SessionItem) =>
  ({
    attemptId: item.attemptId,
    sessionId,
    lemmaKey: item.card.lemmaKey,
    senseNo: item.card.senseNo,
  }) satisfies CardRef

export const sentenceRef = (question: Question) =>
  ({
    source: question.sentence.source,
    slug: question.sentence.slug,
    unitId: question.sentence.unitId,
    sentenceText: question.sentence.text,
    span: question.sentence.span,
  }) satisfies SentenceRef

const isPlan = (value: unknown) =>
  isRecord(value) &&
  typeof value.sessionId === "string" &&
  Array.isArray(value.items) &&
  typeof value.doneToday === "number" &&
  typeof value.carriedOver === "number" &&
  typeof value.fuseTripped === "boolean" &&
  (value.limit === null || typeof value.limit === "number")

const isToday = (value: unknown): value is TodayResponse =>
  isRecord(value) && (value.status === "preparing" || (value.status === "ready" && isPlan(value.plan)))

export const REVIEW_TODAY_KEY = ["review", "today"] as const

export const todayKey = (sessionId: string) => [...REVIEW_TODAY_KEY, sessionId] as const

export const todayQuery = (day: DayBounds, enabled: boolean) =>
  queryOptions({
    queryKey: todayKey(day.sessionId),
    queryFn: enabled
      ? async () => {
          const value = await request("/api/review/today", json("POST", day))
          if (!isToday(value)) throw new Error("unusable plan")
          return value
        }
      : skipToken,
    staleTime: query => (query.state.data?.status === "preparing" ? 0 : Infinity),
    refetchOnWindowFocus: true,
  })

const STATUS_KEY = ["review", "status"] as const

const isStatus = (value: unknown): value is StatusResponse =>
  isRecord(value) &&
  typeof value.planned === "boolean" &&
  typeof value.done === "number" &&
  typeof value.left === "number"

export const statusQuery = (day: DayBounds, enabled: boolean) =>
  queryOptions({
    queryKey: [...STATUS_KEY, day.sessionId] as const,
    queryFn: enabled
      ? async ({ client }) => {
          const value = await request("/api/review/status", json("POST", day))
          if (!isStatus(value)) throw new Error("unusable status")
          const key = todayKey(day.sessionId)
          if (value.planned && client.getQueryData<TodayResponse>(key)?.status === "preparing") {
            void client.invalidateQueries({ queryKey: key })
          }
          return value
        }
      : skipToken,
    staleTime: 0,
    refetchOnWindowFocus: true,
    retry: 1,
  })

export const invalidateReviewStatus = () => void getQueryClient().invalidateQueries({ queryKey: STATUS_KEY })

export const gradeDraftKey = (attemptId: string) => `review-grade:${attemptId}`
export const summaryDraftKey = (sessionId: string) => `review-summary:${sessionId}`

const PENDING_POLL_MS = 2000
const PENDING_TRIES = 45

export const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

const isGradeAnswer = (value: unknown): value is GradeAnswer =>
  isRecord(value) &&
  (value.status === "pending" ||
    (value.status === "done" && typeof value.attemptId === "string" && isGrading(value.grading)))

export const requestGrade = async (
  sessionId: string,
  item: SessionItem,
  question: Question,
  answer: { text: string; textShown: boolean; replays: number },
) => {
  const body = {
    ...cardRef(sessionId, item),
    ...sentenceRef(question),
    answer: answer.text,
    textShown: answer.textShown,
    replays: answer.replays,
  }
  for (let attempt = 0; attempt < PENDING_TRIES; attempt++) {
    const value = await post("/api/review/grade", body, gradeDraftKey(item.attemptId))
    if (!isGradeAnswer(value)) throw new MentorError("unreachable")
    if (value.status === "done") return value.grading
    await wait(PENDING_POLL_MS)
  }
  throw new MentorError("model")
}

const isSummaryAnswer = (value: unknown): value is SummaryAnswer =>
  isRecord(value) && (value.status === "pending" || (value.status === "done" && isSummary(value.summary)))

export const summaryQuery = (sessionId: string | null, answered = 0) =>
  queryOptions({
    queryKey: ["review", "summary", sessionId ?? "", answered] as const,
    queryFn: sessionId
      ? async () => {
          const value = await post("/api/review/summary", { sessionId }, summaryDraftKey(sessionId))
          if (!isSummaryAnswer(value)) throw new MentorError("unreachable")
          return value
        }
      : skipToken,
    staleTime: Infinity,
    refetchInterval: query => (query.state.data?.status === "pending" ? PENDING_POLL_MS : false),
  })

const isCount = (value: unknown) => typeof value === "number" && Number.isFinite(value)

const isExpressions = (value: unknown) =>
  Array.isArray(value) &&
  value.every(item => isRecord(item) && typeof item.expression === "string" && typeof item.right === "boolean")
const isCountOrNull = (value: unknown) => value === null || isCount(value)

const isDayAnswer = (value: unknown): value is DayAnswer =>
  isRecord(value) &&
  isRecord(value.detail) &&
  typeof value.detail.sessionId === "string" &&
  isExpressions(value.detail.fresh) &&
  isExpressions(value.detail.reviewed) &&
  isCountOrNull(value.detail.learnedFresh) &&
  isCountOrNull(value.detail.learnedReviewed) &&
  isRecord(value.summary) &&
  (value.summary.state === "none" ||
    value.summary.state === "writing" ||
    (value.summary.state === "done" && isSummary(value.summary.summary)))

export const dayKey = ["review", "day"] as const

const summaryWriting = (answer: DayAnswer | undefined) =>
  answer?.summary.state === "writing" || (answer?.summary.state === "done" && answer.summary.writing)

export const dayQuery = (sessionId: string | null) =>
  queryOptions({
    queryKey: [...dayKey, sessionId ?? ""] as const,
    queryFn: sessionId
      ? async () => {
          const value = await request("/api/review/day", json("POST", { sessionId }))
          if (!isDayAnswer(value)) throw new Error("unusable day")
          return value
        }
      : skipToken,
    refetchInterval: query => (summaryWriting(query.state.data) ? PENDING_POLL_MS : false),
  })

export type AnswerFailure = "signed-out" | "conflict" | "refused" | "paused" | "unreachable"

export class AnswerError extends Error {
  readonly failure: AnswerFailure
  readonly until: string | null

  constructor(failure: AnswerFailure, until: string | null = null) {
    super(failure)
    this.failure = failure
    this.until = until
  }
}

const isAnswerResult = (value: unknown): value is AnswerResult =>
  isRecord(value) &&
  value.status === "applied" &&
  isRecord(value.card) &&
  typeof value.card.key === "string" &&
  typeof value.card.state === "number" &&
  typeof value.card.due === "string" &&
  typeof value.card.suspended === "boolean" &&
  typeof value.card.rowVersion === "number"

export const sendAnswer = async (body: unknown) => {
  let response: Response
  try {
    response = await fetch("/api/review/answer", { ...json("POST", body), keepalive: true })
  } catch {
    throw new AnswerError("unreachable")
  }
  if (response.status === 401) {
    recheckSession()
    throw new AnswerError("signed-out")
  }
  if (response.status === 409) throw new AnswerError("conflict")
  if (response.status === 400) throw new AnswerError("refused")
  const value: unknown = await response.json().catch(() => null)
  const until = response.status === 503 ? pausedUntilOf(value) : null
  if (until) {
    markPaused(until)
    throw new AnswerError("paused", until)
  }
  if (!response.ok || !isAnswerResult(value)) throw new AnswerError("unreachable")
  markReachable()
  return value.card
}
