import { type HiddenAnswer, type ReviewToday, answerNames, revealsAnswer } from "./mentor-page-context"
import { reviewed } from "./mentor-records-page"
import type { DayDetail, DayExpression, DaySummary } from "./review-history"

export const REVIEW_RECORD_ID = "review:today"

export interface ReviewRecord {
  id: string | null
  text: string
}

const ANSWERED: readonly ReviewToday["status"][] = ["in_progress", "finished"]

export const readsDay = (today: ReviewToday) => ANSWERED.includes(today.status)

const entryText = (entry: DayExpression) => [entry.expression, entry.senseZh ?? ""].join(" ")

const holdBack = (detail: DayDetail, hidden: readonly HiddenAnswer[]) => {
  if (hidden.length === 0) return { detail, heldBack: 0 }
  const entries = [...detail.fresh, ...detail.reviewed]
  const names = (answer: HiddenAnswer) => [
    ...answerNames(answer),
    ...entries.flatMap(entry => (entry.lemmaKey === answer.lemmaKey ? [entry.expression] : [])),
  ]
  const shown = (entry: DayExpression) =>
    hidden.every(
      answer => entry.lemmaKey !== answer.lemmaKey && !revealsAnswer(answer, names(answer), entryText(entry)),
    )
  const kept = { ...detail, fresh: detail.fresh.filter(shown), reviewed: detail.reviewed.filter(shown) }
  return { detail: kept, heldBack: entries.length - kept.fresh.length - kept.reviewed.length }
}

export const todaysReview = (input: {
  today: ReviewToday
  detail: DayDetail | null
  summary: DaySummary | null
  hidden: readonly HiddenAnswer[]
}): { record: ReviewRecord; label: string | null } => {
  const { today } = input
  const counts = {
    ...(today.onScreen === null ? {} : { on_screen: today.onScreen }),
    ...(today.total === null ? {} : { total: today.total }),
    ...(today.answered === null ? {} : { answered: today.answered }),
    ...(today.unsaved > 0 ? { unsaved: today.unsaved } : {}),
    ...(today.failed > 0 ? { failed: today.failed } : {}),
  }
  const base = { day: today.day, status: today.status, ...counts }
  const text = (value: object) => JSON.stringify(value).replaceAll("<", "\\u003c")
  if (!readsDay(today)) return { record: { id: null, text: text(base) }, label: null }
  if (!input.detail) return { record: { id: null, text: text({ ...base, answers_unreadable: true }) }, label: null }

  const { detail, heldBack } = holdBack(input.detail, input.hidden)
  const answers = reviewed(detail)
  const overview =
    today.status === "finished" && input.summary?.state === "done" ? input.summary.summary.overview_zh : null
  const entries = answers.missed_on_first_try.length + answers.right_on_first_try.length
  const record = {
    ...base,
    ...answers,
    ...(heldBack > 0 ? { held_back: heldBack } : {}),
    ...(overview && !input.hidden.some(answer => revealsAnswer(answer, answerNames(answer), overview))
      ? { review_summary: overview }
      : {}),
  }
  if (entries === 0) return { record: { id: null, text: text(record) }, label: null }
  return {
    record: { id: REVIEW_RECORD_ID, text: text(record) },
    label: `today’s review (${answers.right_on_first_try.length} of ${entries} right)`,
  }
}
