import { isRecord } from "../../shared/guards.ts"
import { clozeParts, pickExercise } from "../../shared/review.ts"
import { type GradedAttempt, type PlanItem, type ReviewPlan, cardKey } from "./review-plan"
import { isReviewState } from "./review-state"
import type { ReviewSentence } from "./review-types"

export const PLAN_VERSION = 1

export interface StoredPlan {
  version: number
  sessionId: string
  dayStart: string
  dayEnd: string
  limit: number | null
  carriedOver: number
  items: PlanItem[]
}

const withKey = (item: Omit<PlanItem, "key">): PlanItem => ({
  ...item,
  key: cardKey(item.card.lemmaKey, item.card.senseNo),
})

export const storedPlanOf = (value: unknown, day: { sessionId: string; dayStart: Date }): StoredPlan | null => {
  if (!isRecord(value) || value.version !== PLAN_VERSION || !Array.isArray(value.items)) return null
  if (value.sessionId !== day.sessionId || typeof value.dayStart !== "string") return null
  if (Date.parse(value.dayStart) !== day.dayStart.getTime()) return null
  if (typeof value.carriedOver !== "number" || (value.limit !== null && typeof value.limit !== "number")) return null
  const plan = value as unknown as Omit<StoredPlan, "items"> & { items: Omit<PlanItem, "key">[] }
  return { ...plan, items: plan.items.map(withKey) }
}

export interface DayCard {
  lemmaKey: string
  senseNo: number
  due: Date
  state: number
  suspended: boolean
  rowVersion: number
}

export interface DayState {
  dayEnd: Date
  cards: readonly DayCard[]
  units: readonly { id: string; lemmaKey: string; senseNo: number }[]
  answered: readonly { lemmaKey: string; senseNo: number }[]
  graded: readonly GradedAttempt[]
  doneToday: number
  newToday: number
  fuseTripped: boolean
}

const kindFor = (sentence: ReviewSentence, item: PlanItem, repeat: boolean, fuseTripped: boolean) =>
  pickExercise({
    source: sentence.source,
    repeat,
    fuseTripped,
    clozeable: clozeParts(sentence.text, sentence.span, item.card.forms) !== null,
  })

const withCard = (item: PlanItem, card: DayCard | undefined): PlanItem => ({
  ...item,
  card: { ...item.card, isNew: card === undefined, state: card?.state ?? null, rowVersion: card?.rowVersion ?? 0 },
  dueAt: card ? card.due.toISOString() : item.dueAt,
})

const asked = (item: PlanItem, sentence: ReviewSentence | null, repeat: boolean, fuseTripped: boolean) => {
  if (sentence === null) return null
  const kind = kindFor(sentence, item, repeat, fuseTripped)
  if (kind === null) return null
  return { ...item, sentence, kind, generatedId: sentence.source === "generated" ? item.generatedId : null }
}

export const remainingPlan = (plan: StoredPlan, state: DayState): ReviewPlan => {
  const cards = new Map(state.cards.map(card => [cardKey(card.lemmaKey, card.senseNo), card]))
  const liveKeys = new Set(state.units.map(unit => cardKey(unit.lemmaKey, unit.senseNo)))
  const liveUnits = new Set(state.units.map(unit => unit.id))
  const answered = new Set(state.answered.map(attempt => cardKey(attempt.lemmaKey, attempt.senseNo)))
  const names = new Map<string, string | null>()
  for (const item of plan.items) {
    for (const sentence of [item.sentence, item.own]) if (sentence?.slug) names.set(sentence.slug, sentence.episodeName)
  }
  const graded = new Map<string, GradedAttempt>()
  for (const attempt of state.graded) {
    const key = cardKey(attempt.lemmaKey, attempt.senseNo)
    if (!graded.has(key)) graded.set(key, attempt)
  }
  const usable = (sentence: ReviewSentence | null) =>
    sentence !== null && (sentence.source !== "own" || sentence.unitId === null || liveUnits.has(sentence.unitId))

  let carriedOver = plan.carriedOver
  const first: PlanItem[] = []
  const rest: PlanItem[] = []
  for (const planned of plan.items) {
    const card = cards.get(planned.key)
    if (!liveKeys.has(planned.key) || card?.suspended) continue
    const item = withCard(planned, card)
    if (item.missing) {
      rest.push(item)
      continue
    }
    const attempt = graded.get(item.key)
    if (attempt) {
      first.push({
        ...item,
        sentence: {
          source: attempt.source,
          slug: attempt.slug,
          episodeName: attempt.slug === null ? null : (names.get(attempt.slug) ?? null),
          text: attempt.sentenceText,
          span: attempt.span ?? "",
          zh: attempt.referenceZh,
          unitId: attempt.unitId,
        },
        kind: "translate",
        generatedId: attempt.source === "generated" ? attempt.id : null,
        graded: {
          attemptId: attempt.id,
          answer: attempt.answer,
          feedback: attempt.feedback,
          mentorGrade: attempt.mentorGrade,
          textShown: attempt.textShown,
          replays: attempt.replays,
        },
      })
      continue
    }
    if (answered.has(item.key)) {
      if (!card || isReviewState(card.state) || card.due >= state.dayEnd) continue
      const sentence = item.sentence?.source === "generated" ? item.own : item.sentence
      const again = usable(sentence) ? asked(item, sentence, true, state.fuseTripped) : null
      if (again) rest.push(again)
      continue
    }
    const sentence = usable(item.sentence) ? item.sentence : usable(item.own) ? item.own : null
    const fused = state.fuseTripped && item.kind === "translate"
    const next =
      sentence === item.sentence && !fused
        ? item
        : asked(item, sentence?.source === "generated" ? item.own : sentence, false, state.fuseTripped)
    if (next) rest.push(next)
    else if (fused) carriedOver++
  }

  return {
    sessionId: plan.sessionId,
    limit: plan.limit,
    items: [...first, ...rest],
    doneToday: state.doneToday,
    newToday: state.newToday,
    carriedOver,
    fuseTripped: state.fuseTripped,
  }
}

export const leftOf = (plan: Pick<ReviewPlan, "limit" | "doneToday" | "items">) => {
  const asking = plan.items.filter(item => !item.missing).length
  return plan.limit === null ? asking : Math.max(0, Math.min(asking, plan.limit - plan.doneToday))
}

export type ReviewDot = "unstarted" | "started" | null

export const reviewDotOf = (status: { planned: boolean; done: number; left: number } | null | undefined): ReviewDot => {
  if (!status?.planned || status.left === 0) return null
  return status.done === 0 ? "unstarted" : "started"
}
