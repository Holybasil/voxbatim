import type { ExerciseKind } from "../../shared/review.ts"
import type { ReviewSentence } from "./review-types"

export const SOON_MS = 20 * 60_000

export interface GradedAttempt {
  id: string
  lemmaKey: string
  senseNo: number
  source: ReviewSentence["source"]
  slug: string | null
  sentenceText: string
  span: string | null
  unitId: string | null
  answer: string
  feedback: unknown
  mentorGrade: 1 | 2 | 3
  textShown: boolean
  replays: number
  referenceZh: string | null
}

export interface PlanCard {
  lemmaKey: string
  senseNo: number
  lemmaDisplay: string
  senseZh: string
  forms: string[]
  isNew: boolean
  state: number | null
  rowVersion: number
}

export type PlanGraded = Pick<GradedAttempt, "answer" | "feedback" | "mentorGrade" | "textShown" | "replays"> & {
  attemptId: string
}

export interface PlanItem {
  key: string
  card: PlanCard
  sentence: ReviewSentence | null
  own: ReviewSentence | null
  kind: ExerciseKind | null
  missing: boolean
  generatedId: string | null
  graded: PlanGraded | null
  dueAt: string | null
}

export interface ReviewPlan {
  sessionId: string
  limit: number | null
  items: PlanItem[]
  doneToday: number
  newToday: number
  carriedOver: number
  fuseTripped: boolean
}

export const cardKey = (lemmaKey: string, senseNo: number) => `${lemmaKey}\u0000${senseNo}`
