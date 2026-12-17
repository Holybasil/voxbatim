import type { Summary } from "./review-grade"
import { cardKey } from "./review-plan"

export const LEARNED_AFTER_DAYS = 21
export const UNKNOWN_INTERVAL = -1

export type Tier = "shaky" | "sticking" | "learned"
export type TierCounts = Record<Tier, number>

export const tierOf = (intervalDays: number): Tier =>
  intervalDays < 1 ? "shaky" : intervalDays <= LEARNED_AFTER_DAYS ? "sticking" : "learned"

export interface DayAttempt {
  lemmaKey: string
  senseNo: number
  expression: string
  senseZh: string | null
  grade: number
  intervalBefore: number
  intervalAfter: number
  appliedAt: string
}

export interface CardAttempt {
  lemmaKey: string
  senseNo: number
  sessionId: string
  appliedAt: string | null
}

export interface DayExpression {
  lemmaKey: string
  senseNo: number
  expression: string
  senseZh: string | null
  right: boolean
}

export interface DayDetail {
  sessionId: string
  fresh: DayExpression[]
  reviewed: DayExpression[]
  learnedFresh: number | null
  learnedReviewed: number | null
}

const crossedLine = (attempt: DayAttempt) =>
  attempt.intervalBefore !== UNKNOWN_INTERVAL &&
  attempt.intervalAfter !== UNKNOWN_INTERVAL &&
  attempt.intervalBefore <= LEARNED_AFTER_DAYS &&
  attempt.intervalAfter > LEARNED_AFTER_DAYS

const isKnown = (attempt: DayAttempt) =>
  attempt.intervalBefore !== UNKNOWN_INTERVAL && attempt.intervalAfter !== UNKNOWN_INTERVAL

const firstSessions = (history: readonly CardAttempt[]) => {
  const first = new Map<string, { sessionId: string; at: number }>()
  for (const row of history) {
    if (row.appliedAt === null) continue
    const key = cardKey(row.lemmaKey, row.senseNo)
    const at = Date.parse(row.appliedAt)
    const seen = first.get(key)
    if (!seen || at < seen.at) first.set(key, { sessionId: row.sessionId, at })
  }
  return first
}

export const describeDay = (
  sessionId: string,
  attempts: readonly DayAttempt[],
  history: readonly CardAttempt[],
): DayDetail => {
  const firsts = firstSessions(history)
  const cards = new Map<string, DayAttempt[]>()
  for (const attempt of [...attempts].sort((a, b) => Date.parse(a.appliedAt) - Date.parse(b.appliedAt))) {
    const key = cardKey(attempt.lemmaKey, attempt.senseNo)
    cards.set(key, [...(cards.get(key) ?? []), attempt])
  }

  const known = attempts.some(isKnown)
  const detail: DayDetail = {
    sessionId,
    fresh: [],
    reviewed: [],
    learnedFresh: known ? 0 : null,
    learnedReviewed: known ? 0 : null,
  }
  for (const [key, group] of cards) {
    const [first] = group
    const fresh = (firsts.get(key)?.sessionId ?? sessionId) === sessionId
    ;(fresh ? detail.fresh : detail.reviewed).push({
      lemmaKey: first.lemmaKey,
      senseNo: first.senseNo,
      expression: first.expression,
      senseZh: first.senseZh,
      right: first.grade >= 2,
    })
    if (known && group.some(crossedLine)) {
      if (fresh) detail.learnedFresh! += 1
      else detail.learnedReviewed! += 1
    }
  }
  return detail
}

export const mergeDays = (sessionId: string, days: readonly DayDetail[]): DayDetail => {
  const seen = new Set<string>()
  const merged: DayDetail = { sessionId, fresh: [], reviewed: [], learnedFresh: null, learnedReviewed: null }
  const add = (total: number | null, count: number | null) => (count === null ? total : (total ?? 0) + count)
  for (const day of days) {
    for (const [list, into] of [
      [day.fresh, merged.fresh],
      [day.reviewed, merged.reviewed],
    ] as const) {
      for (const expression of list) {
        const key = cardKey(expression.lemmaKey, expression.senseNo)
        if (seen.has(key)) continue
        seen.add(key)
        into.push(expression)
      }
    }
    merged.learnedFresh = add(merged.learnedFresh, day.learnedFresh)
    merged.learnedReviewed = add(merged.learnedReviewed, day.learnedReviewed)
  }
  return merged
}

export const dayTotal = (detail: DayDetail) => detail.fresh.length + detail.reviewed.length

export const dayLearned = (detail: DayDetail) =>
  detail.learnedFresh === null || detail.learnedReviewed === null ? null : detail.learnedFresh + detail.learnedReviewed

export interface StoredSummaryRow {
  status: string
  body: Summary | null
  stale: boolean
}

export type DaySummary =
  { state: "done"; summary: Summary; writing: boolean } | { state: "writing" } | { state: "none" }

export const daySummaryOf = (row: StoredSummaryRow | null): DaySummary => {
  const writing = row?.status === "pending" && !row.stale
  if (row?.body) return { state: "done", summary: row.body, writing }
  return writing ? { state: "writing" } : { state: "none" }
}

export interface DayAnswer {
  detail: DayDetail
  summary: DaySummary
}
