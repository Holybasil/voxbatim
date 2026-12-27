import { type ExerciseKind, clozeParts, pickExercise } from "../../shared/review.ts"
import type { MentorFailure } from "./mentor-exchange"
import type { ReviewToday } from "./mentor-page-context"
import type { ModelCause } from "./model-cause"
import { type PlanItem, type ReviewPlan, SOON_MS } from "./review-plan"
import { isReviewState } from "./review-state"
import type { ReviewSentence } from "./review-types"

export interface SessionItem extends PlanItem {
  attemptId: string
  repeat: boolean
  notBefore: number | null
}

export interface SessionState {
  sessionId: string
  limit: number | null
  queue: SessionItem[]
  held: string | null
  doneToday: number
  carriedOver: number
  fuseTripped: boolean
}

export interface CardOutcome {
  key: string
  state: number
  due: string
  suspended: boolean
  rowVersion: number
}

export interface Question {
  sentence: ReviewSentence
  kind: ExerciseKind
}

type NewId = () => string

const notBeforeOf = (item: PlanItem, now: number) => {
  if (item.card.state === null || isReviewState(item.card.state) || item.dueAt === null) return null
  const due = Date.parse(item.dueAt)
  return due > now ? due : null
}

const exerciseFor = (sentence: ReviewSentence, item: SessionItem, repeat: boolean, fuseTripped: boolean) =>
  pickExercise({
    source: sentence.source,
    repeat,
    fuseTripped,
    clozeable: clozeParts(sentence.text, sentence.span, item.card.forms) !== null,
  })

export const startSession = (plan: ReviewPlan, newId: NewId, now: number): SessionState => ({
  sessionId: plan.sessionId,
  limit: plan.limit,
  queue: plan.items.map(item => ({
    ...item,
    attemptId: item.graded?.attemptId ?? item.generatedId ?? newId(),
    repeat: false,
    notBefore: plan.limit === null ? null : notBeforeOf(item, now),
  })),
  held: null,
  doneToday: plan.doneToday,
  carriedOver: plan.carriedOver,
  fuseTripped: plan.fuseTripped,
})

const limitReached = (state: SessionState) => state.limit !== null && state.doneToday >= state.limit

export const currentItem = (state: SessionState, now: number): SessionItem | null => {
  const held = state.held === null ? undefined : state.queue.find(item => item.attemptId === state.held)
  if (held) return held
  const missing = state.queue.find(item => item.missing)
  if (missing) return missing
  if (limitReached(state)) return null
  const ready = state.queue.find(item => item.notBefore === null || item.notBefore <= now)
  if (ready) return ready
  let soonest: SessionItem | null = null
  for (const item of state.queue) {
    if (item.notBefore === null || item.notBefore - now > SOON_MS) continue
    if (soonest === null || item.notBefore < (soonest.notBefore as number)) soonest = item
  }
  return soonest
}

export const reviewCounter = (state: Pick<SessionState, "doneToday" | "queue" | "limit">) => {
  const left = state.queue.filter(item => !item.missing).length
  const total = state.limit === null ? state.doneToday + left : Math.min(state.limit, state.doneToday + left)
  return total === 0 ? null : { onScreen: Math.min(state.doneToday + 1, total), total }
}

export const reviewTodayOf = (input: {
  day: string
  session: SessionState | null
  onScreen: boolean
  stopped?: boolean
  plan: "preparing" | "ready" | null
  writes: readonly { failure: unknown }[]
}): ReviewToday => {
  const failed = input.writes.filter(write => write.failure !== null).length
  const unsaved = input.writes.length - failed
  const state = (status: ReviewToday["status"], onScreen: number | null = null, total: number | null = null) => ({
    day: input.day,
    status,
    onScreen,
    total,
    answered: null,
    unsaved,
    failed,
  })
  const { session } = input
  if (!session) return state(input.plan === "preparing" ? "preparing" : "loading")
  if (!input.onScreen && input.plan === null) return state("loading")
  const counter = reviewCounter(session)
  if (input.stopped) return state(session.doneToday === 0 ? "not_started" : "in_progress", null, counter?.total ?? null)
  if (input.onScreen) {
    return state(
      session.doneToday === 0 ? "not_started" : "in_progress",
      counter?.onScreen ?? null,
      counter?.total ?? null,
    )
  }
  if (input.writes.length > 0) return state("in_progress", null, counter?.total ?? null)
  return session.doneToday > 0 ? { ...state("finished"), answered: session.doneToday } : state("none_due")
}

export const questionOf = (item: SessionItem): Question | null =>
  item.missing || item.sentence === null || item.kind === null ? null : { sentence: item.sentence, kind: item.kind }

export const holdItem = (state: SessionState, attemptId: string): SessionState =>
  state.held === attemptId ? state : { ...state, held: attemptId }

const without = (state: SessionState, attemptId: string) => state.queue.filter(item => item.attemptId !== attemptId)

const release = (state: SessionState, attemptId: string) => (state.held === attemptId ? null : state.held)

export const completeItem = (state: SessionState, attemptId: string): SessionState => {
  const item = state.queue.find(entry => entry.attemptId === attemptId)
  if (!item) return state
  return {
    ...state,
    queue: without(state, attemptId),
    held: release(state, attemptId),
    doneToday: state.doneToday + 1,
  }
}

export const dropItem = (state: SessionState, attemptId: string): SessionState => ({
  ...state,
  queue: without(state, attemptId),
  held: release(state, attemptId),
})

export const skipForNow = (state: SessionState, attemptId: string): SessionState => {
  const item = state.queue.find(entry => entry.attemptId === attemptId)
  if (!item) return state
  return { ...state, queue: [...without(state, attemptId), item], held: release(state, attemptId) }
}

export const applyOutcome = (
  state: SessionState,
  done: SessionItem,
  outcome: CardOutcome,
  newId: NewId,
): SessionState => {
  const updated = { rowVersion: outcome.rowVersion, state: outcome.state, isNew: false }
  const card = { ...done.card, ...updated }
  const queue = state.queue.map(item =>
    item.key === outcome.key ? { ...item, card: { ...item.card, ...updated } } : item,
  )
  if (outcome.suspended || isReviewState(outcome.state) || queue.some(item => item.key === outcome.key)) {
    return { ...state, queue }
  }
  const sentence = done.sentence === null || done.sentence.source === "generated" ? done.own : done.sentence
  if (sentence === null) return { ...state, queue }
  const kind = exerciseFor(sentence, done, true, state.fuseTripped)
  if (kind === null) return { ...state, queue }
  const again: SessionItem = {
    ...done,
    card,
    sentence,
    kind,
    generatedId: null,
    graded: null,
    missing: false,
    dueAt: outcome.due,
    attemptId: newId(),
    repeat: true,
    notBefore: Date.parse(outcome.due),
  }
  return { ...state, queue: [...queue, again] }
}

const blankOnly = (item: SessionItem, newId: NewId): SessionItem | null => {
  if (item.missing || item.graded !== null || item.kind === "cloze") return item
  const sentence = item.sentence?.source === "generated" ? item.own : item.sentence
  if (sentence === null) return null
  const kind = exerciseFor(sentence, item, item.repeat, true)
  return kind === null ? null : { ...item, sentence, kind, generatedId: null, attemptId: newId() }
}

export const tripFuse = (state: SessionState, newId: NewId): SessionState => {
  if (state.fuseTripped) return state
  let held: string | null = null
  const queue: SessionItem[] = []
  for (const item of state.queue) {
    const next = blankOnly(item, newId)
    if (next === null) continue
    if (item.attemptId === state.held) held = next.attemptId
    queue.push(next)
  }
  return {
    ...state,
    fuseTripped: true,
    queue,
    held,
    carriedOver: state.carriedOver + state.queue.length - queue.length,
  }
}

export type GradingStop = "offline" | "unreachable" | "signed-out" | "paused" | ModelCause | "mentor"

export interface GradingTrouble {
  failures: number
  stop: GradingStop | null
  attemptId: string | null
}

export const NO_TROUBLE: GradingTrouble = { failures: 0, stop: null, attemptId: null }

const FAILURES_TO_STOP = 2

export const RESUMED: GradingTrouble = { failures: FAILURES_TO_STOP - 1, stop: null, attemptId: null }

export interface GradeFailure {
  failure: MentorFailure
  online: boolean
  threw: boolean
  cause: ModelCause | null
}

const ONE_QUESTION: readonly MentorFailure[] = ["fuse", "not-set-up", "changed", "no-analysis"]

const stopOf = ({ failure, online, threw, cause }: GradeFailure): GradingStop | null => {
  if (ONE_QUESTION.includes(failure)) return null
  if (failure === "signed-out") return "signed-out"
  if (failure === "paused") return "paused"
  if (failure === "unreachable" && !online) return "offline"
  if (failure === "unreachable" && threw) return "unreachable"
  return failure === "model" && cause ? cause : "mentor"
}

export const gradingFailed = (trouble: GradingTrouble, attemptId: string, failed: GradeFailure): GradingTrouble => {
  const stop = stopOf(failed)
  if (stop === null) return trouble
  return { failures: stop === "paused" ? FAILURES_TO_STOP : trouble.failures + 1, stop, attemptId }
}

export const gradingStopOf = (trouble: GradingTrouble): GradingStop | null =>
  trouble.failures >= FAILURES_TO_STOP ? trouble.stop : null

export const regradesOnResume = (trouble: GradingTrouble, shownId: string | null) =>
  shownId !== null && trouble.attemptId === shownId
