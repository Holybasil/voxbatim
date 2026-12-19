import { dayKey } from "../../shared/day.ts"
import { isRecord } from "../../shared/guards.ts"
import { hasDayContent } from "./day-record.ts"
import { addDayKey } from "./mentor-candidates.ts"

export const EXCERPT_MAX = 100
export const NAME_MAX = 60
export const DAY_TITLE = "Yesterday’s summary, fresh off the press!"
export const WEEK_TITLE = "A little look back at your week."

const graphemes = text => Array.from(new Intl.Segmenter().segment(text), part => part.segment)

const clip = (text, max) => {
  const parts = graphemes(text.replace(/\s+/g, " ").trim())
  if (parts.length <= max) return parts.join("")
  const kept = parts.slice(0, max - 1).join("")
  return `${kept.trimEnd()}…`
}

export const excerpt = text => clip(text, EXCERPT_MAX)

const minutes = seconds => Math.max(1, Math.round(seconds / 60))

export const dayLine = ({ listened, reviewed, shadowed = 0 }) => {
  const parts: string[] = []
  if (listened.length > 0) {
    const [top, ...rest] = listened
    const more = rest.length > 0 ? ` +${rest.length} more` : ""
    parts.push(`${minutes(top.seconds)} min of ${clip(top.name, NAME_MAX)}${more}`)
  }
  if (reviewed > 0) parts.push(`${reviewed} reviewed`)
  if (shadowed > 0) parts.push(`${shadowed} ${shadowed === 1 ? "line" : "lines"} shadowed`)
  return parts.join(" · ")
}

const WEEK_READY = "Your week in review is ready."

const isDayKey = value => typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value)
const firstParagraph = value =>
  Array.isArray(value) && value.length > 0 && value.every(part => typeof part === "string") && value[0].trim() !== ""
    ? value[0]
    : null

export const pushable = (row, today, stats?) => {
  if (row.pushed_at !== null || row.seen_at !== null || !isRecord(row.body)) return null
  if (row.kind === "day_summary") {
    const written = row.body.version >= 3 ? hasDayContent(row.body) : firstParagraph(row.body.comment) !== null
    if (row.period !== addDayKey(today, -1) || row.body.empty === true || !written) return null
    return {
      id: String(row.id),
      topic: "day",
      title: DAY_TITLE,
      body: dayLine(stats),
      path: `/records/${row.period}/summary`,
    }
  }
  if (row.kind === "mentor_overview") {
    const week = isRecord(row.body.week) ? row.body.week : null
    const review = isRecord(row.body.review) ? row.body.review : null
    const first = review
      ? typeof review.lead === "string" && review.lead.trim() !== ""
        ? review.lead
        : WEEK_READY
      : firstParagraph(row.body.summary)
    if (row.period !== today || !week || !isDayKey(week.start) || !isDayKey(week.end) || first === null) return null
    return {
      id: String(row.id),
      topic: "week",
      title: WEEK_TITLE,
      body: excerpt(first),
      path: `/records/week/${week.start}/summary`,
    }
  }
  return null
}

export type SendOutcome = { kind: "sent" } | { kind: "gone" } | { kind: "failed"; reason: string }

export const sendOutcome = (error): SendOutcome => {
  if (!error) return { kind: "sent" }
  if (error.statusCode === 404 || error.statusCode === 410) return { kind: "gone" }
  if (typeof error.statusCode === "number")
    return { kind: "failed", reason: `${error.statusCode} ${error.body ?? ""}`.trim() }
  return { kind: "failed", reason: error.message ?? String(error) }
}

export const shouldMarkPushed = (outcomes: SendOutcome[]) => outcomes.some(outcome => outcome.kind === "sent")

export const failureLine = ({ device, createdAt }, outcome) =>
  `${device} (on since ${dayKey(new Date(createdAt))}): ${outcome.kind === "gone" ? "subscription gone, removed" : outcome.reason}`
