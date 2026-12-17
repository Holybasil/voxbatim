import { DefaultScheduler, type DefaultSchedulerCard, type Grade, type State } from "ts-fsrs"

export const FSRS_PARAMS_VERSION = 1
export const LAPSE_LIMIT = 8

const FSRS_OPTIONS = {
  desiredRetention: 0.9,
  enableShortTerm: true,
  learningSteps: ["10m"],
  relearningSteps: ["10m"],
  allowModelOverride: false,
  enableFuzz: true,
} as const

export type SchedulerCard = DefaultSchedulerCard

export type ReviewGrade = 1 | 2 | 3 | 4

let schedulerPromise: ReturnType<typeof DefaultScheduler<"FSRS-7">> | null = null

const scheduler = () => {
  schedulerPromise ??= DefaultScheduler<"FSRS-7">({
    ...FSRS_OPTIONS,
    learningSteps: [...FSRS_OPTIONS.learningSteps],
    relearningSteps: [...FSRS_OPTIONS.relearningSteps],
  })
  return schedulerPromise
}

const NUMBER_FIELDS = [
  "stability",
  "stabilityFast",
  "difficulty",
  "state",
  "reps",
  "lapses",
  "scheduledDays",
  "learningStep",
] as const

const toDate = (value: unknown): Date | null => {
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value
  if (typeof value !== "string" && typeof value !== "number") return null
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? null : date
}

export const reviveCard = (value: unknown): SchedulerCard | null => {
  if (typeof value !== "object" || value === null) return null
  const raw = value as Record<string, unknown>
  if (NUMBER_FIELDS.some(field => typeof raw[field] !== "number" || !Number.isFinite(raw[field]))) return null
  if (typeof raw.cardId !== "string" || typeof raw.scheduleStatus !== "string") return null
  const dueAt = toDate(raw.dueAt)
  if (!dueAt) return null
  const lastReviewAt = raw.lastReviewAt === null || raw.lastReviewAt === undefined ? null : toDate(raw.lastReviewAt)
  if (raw.lastReviewAt && !lastReviewAt) return null
  return { ...raw, dueAt, lastReviewAt } as SchedulerCard
}

export interface ScheduledCard {
  card: SchedulerCard
  due: Date
  state: State
  reps: number
  lapses: number
  suspended: boolean
}

export const scheduleNext = async (
  stored: SchedulerCard | null,
  grade: ReviewGrade,
  now: Date,
): Promise<ScheduledCard> => {
  const fsrs = await scheduler()
  const card = stored ?? fsrs.newCard({ now })
  const { card: next } = fsrs.review({ card, grade: grade as Grade, now })
  return {
    card: next,
    due: next.dueAt,
    state: next.state,
    reps: next.reps,
    lapses: next.lapses,
    suspended: next.lapses >= LAPSE_LIMIT,
  }
}
