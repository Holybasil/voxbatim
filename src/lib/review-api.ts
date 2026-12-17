import type { Grading, Summary } from "./review-grade"
import type { ReviewPlan } from "./review-plan"
import type { CardOutcome } from "./review-session"

export type TodayResponse = { status: "ready"; plan: ReviewPlan } | { status: "preparing" }

export interface StatusResponse {
  planned: boolean
  done: number
  left: number
}

export type GradeAnswer = { status: "done"; attemptId: string; grading: Grading } | { status: "pending" }

export interface AnswerResult {
  status: "applied"
  card: CardOutcome
}

export type SummaryAnswer = { status: "done"; summary: Summary } | { status: "pending" }
