import { createStore } from "zustand/vanilla"

import type { ReviewGrade } from "./fsrs-card"
import { invalidateMentorPanel } from "./mentor-panel-sync"
import { getQueryClient } from "./query-client"
import { RECORDS_KEY } from "./records-sync"
import type { ReviewPlan } from "./review-plan"
import {
  type GradeFailure,
  type GradingTrouble,
  NO_TROUBLE,
  type Question,
  RESUMED,
  type SessionItem,
  type SessionState,
  applyOutcome,
  completeItem,
  dropItem,
  gradingFailed,
  holdItem,
  regradesOnResume,
  skipForNow,
  startSession,
  tripFuse,
} from "./review-session"
import {
  AnswerError,
  type AnswerFailure,
  cardRef,
  dayKey,
  invalidateReviewStatus,
  sendAnswer,
  sentenceRef,
  todayKey,
} from "./review-sync"
import type { GradeBy } from "./review-types"
import { newId } from "./units-store"

export interface AnswerInput {
  grade: ReviewGrade
  gradeBy: GradeBy
  textShown: boolean
  replays: number
  answers: string[] | null
}

export interface PendingWrite {
  attemptId: string
  item: SessionItem
  body: ReturnType<typeof answerBody>
  failure: AnswerFailure | null
}

export interface ReviewState {
  planVersion: number
  session: SessionState | null
  writes: PendingWrite[]
  sending: boolean
  conflict: boolean
  grading: GradingTrouble
}

export const reviewStore = createStore<ReviewState>(() => ({
  planVersion: 0,
  session: null,
  writes: [],
  sending: false,
  conflict: false,
  grading: NO_TROUBLE,
}))

const update = (change: (session: SessionState) => SessionState) =>
  reviewStore.setState(state => (state.session ? { session: change(state.session) } : {}))

export const fuseTripped = () => update(session => tripFuse(session, newId))

export const draftSession = (plan: ReviewPlan) => startSession(plan, newId, Date.now())

export const startReview = (plan: ReviewPlan, version: number, draft?: SessionState) => {
  const state = reviewStore.getState()
  if (state.planVersion === version && state.session?.sessionId === plan.sessionId) return
  reviewStore.setState({ planVersion: version, session: draft ?? draftSession(plan), conflict: false })
}

export const holdCurrent = (attemptId: string) => update(session => holdItem(session, attemptId))

const answerBody = (session: SessionState, item: SessionItem, question: Question, input: AnswerInput) => ({
  ...cardRef(session.sessionId, item),
  rowVersion: item.card.rowVersion,
  grade: input.grade,
  gradeBy: input.gradeBy,
  textShown: input.textShown,
  replays: input.replays,
  kind: question.kind,
  ...(question.kind === "cloze" ? { ...sentenceRef(question), answers: input.answers ?? [] } : {}),
})

const flush = async () => {
  if (reviewStore.getState().sending) return
  reviewStore.setState({ sending: true })
  try {
    for (;;) {
      const next = reviewStore.getState().writes[0]
      if (!next || next.failure !== null) return
      try {
        const card = await sendAnswer(next.body)
        reviewStore.setState(state => ({
          writes: state.writes.filter(write => write.attemptId !== next.attemptId),
          session: state.session ? applyOutcome(state.session, next.item, card, newId) : state.session,
        }))
        void getQueryClient().invalidateQueries({ queryKey: RECORDS_KEY })
        void getQueryClient().invalidateQueries({ queryKey: dayKey })
        invalidateReviewStatus()
        invalidateMentorPanel()
      } catch (error) {
        const failure = error instanceof AnswerError ? error.failure : "unreachable"
        if (failure === "conflict") {
          reviewStore.setState(state => ({
            writes: state.writes.filter(write => write.attemptId !== next.attemptId),
            conflict: true,
          }))
          continue
        }
        reviewStore.setState(state => ({
          writes: state.writes.map(write => (write.attemptId === next.attemptId ? { ...write, failure } : write)),
        }))
        return
      }
    }
  } finally {
    reviewStore.setState({ sending: false })
    const { conflict, writes, session } = reviewStore.getState()
    if (conflict && writes.length === 0 && session) {
      void getQueryClient().invalidateQueries({ queryKey: todayKey(session.sessionId) })
    }
  }
}

export const finishItem = (item: SessionItem, question: Question, input: AnswerInput) => {
  const { session } = reviewStore.getState()
  if (!session) return
  const write: PendingWrite = {
    attemptId: item.attemptId,
    item,
    body: answerBody(session, item, question, input),
    failure: null,
  }
  reviewStore.setState(state => ({
    session: state.session ? completeItem(state.session, item.attemptId) : state.session,
    writes: [...state.writes, write],
  }))
  void flush()
}

export const retryWrites = () => {
  reviewStore.setState(state => ({ writes: state.writes.map(write => ({ ...write, failure: null })) }))
  void flush()
}

export const discardFailedWrites = () =>
  reviewStore.setState(state => ({ writes: state.writes.filter(write => write.failure === null) }))

export const flushWrites = () => {
  if (reviewStore.getState().writes.some(write => write.failure === "unreachable")) retryWrites()
  else void flush()
}

export const skipItem = (attemptId: string) => update(session => skipForNow(session, attemptId))

export const dropCurrent = (attemptId: string) => update(session => dropItem(session, attemptId))

let regrade: (() => void) | null = null

export const gradeFailed = (attemptId: string, failed: GradeFailure, retry: () => void) => {
  regrade = retry
  reviewStore.setState(state => ({ grading: gradingFailed(state.grading, attemptId, failed) }))
}

export const clearGradingTrouble = () => {
  regrade = null
  reviewStore.setState({ grading: NO_TROUBLE })
}

export const tryGradingAgain = (shownId: string | null) => {
  const again = regradesOnResume(reviewStore.getState().grading, shownId) ? regrade : null
  regrade = null
  reviewStore.setState({ grading: RESUMED })
  again?.()
}
