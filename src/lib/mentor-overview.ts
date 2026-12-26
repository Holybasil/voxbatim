import { PHONETIC } from "../../shared/shadow.ts"
import { WEAKNESS_NAMES, type Weakness, isWeakness } from "../../shared/weakness.ts"
import { MONTHS, addDays, dayFromKey, localDayKey, startOfWeek } from "./finished-grid"
import { routeOf } from "./mentor-scope"
import type { RecordsTarget } from "./records"
import { RECORDS_PATH, isRecordsPath, withoutTrailingSlash } from "./records-route"
import type { StatusResponse } from "./review-api"
import { type Tier, tierOf } from "./review-history"
import { cardKey } from "./review-plan"

export { WEAKNESS_NAMES }

export interface SenseRef {
  lemmaKey: string
  senseNo: number
}

export type PractiseEntry =
  | { profileId: string; kind: "pattern"; note: string; members: SenseRef[]; missedOn: string[] }
  | {
      profileId: string
      kind: "expression"
      lemmaKey: string
      senseNo: number
      reasons: string[]
      weakness?: Weakness | null
    }

export interface ReviewRow {
  title: string | null
  label: string | null
  zh: string
}

export interface ReviewSection {
  text: string
  rows: ReviewRow[]
}

export interface WeekReview {
  lead: string | null
  activity: string | null
  patterns: ReviewSection | null
  progress: ReviewSection | null
  focus: string | null
}

export type ShadowKind = "dropped" | "ending" | "sound" | "unclear"

export interface ShadowLineRef {
  slug: string
  sentence: string
  zh: string | null
}

export interface ShadowWord {
  word: string
  noteZh: string
  kind: ShadowKind
  sound: string | null
  lines: ShadowLineRef[]
}

export interface OverviewBody {
  summary: string[] | null
  review: WeekReview | null
  practise: PractiseEntry[]
  shadow: ShadowWord[]
}

export type PractiseRow =
  | { profileId: string; kind: "pattern"; note: string; memberCount: number; missedOn: string[]; done: boolean }
  | {
      profileId: string
      kind: "expression"
      expression: string
      tier: Tier | null
      reasons: string[]
      weakness: Weakness | null
      done: boolean
    }

export interface OverviewAnswer {
  goal: string | null
  overview: {
    id: string
    period: string
    practise: PractiseRow[]
  } | null
}

export interface BubbleAnswer {
  hasGoal: boolean
  day: { id: string; period: string; empty: boolean; seen: boolean } | null
  week: { id: string; start: string; end: string; seen: boolean } | null
}

export interface PractiseLeft {
  start: string
  left: number
}

export type Bubble =
  | { kind: "day"; id: string; period: string; empty: boolean }
  | { kind: "week"; id: string; start: string }
  | { kind: "both"; day: { id: string; period: string }; week: { id: string; start: string } }
  | { kind: "review"; day: string; left: number; started: boolean }
  | { kind: "goal" }
  | { kind: "practise"; start: string; left: number }
  | { kind: "continue"; slug: string; name: string }
  | null

export const GOAL_BUBBLE = "goal"

type BubblePage = "episode" | "review" | "home" | "practise-week" | "other"

export interface BubbleInputs {
  answer: BubbleAnswer | null | undefined
  review: StatusResponse | null | undefined
  practise: PractiseLeft | null | undefined
  continuing: { slug: string; name: string } | null | undefined
  page: BubblePage
  here: RecordsTarget | null
  reading: boolean
  today: string
}

const lastWeekStart = (today: string) => localDayKey(startOfWeek(addDays(dayFromKey(today), -7)))

export const bubblePageOf = (pathname: string, practiseStart: string | null): BubblePage => {
  const route = routeOf(pathname)
  if (route?.kind === "episode") return "episode"
  if (route?.kind === "review") return "review"
  if (route?.kind === "home") return "home"
  if (route?.kind === "records" && route.target.kind === "week" && route.target.start === practiseStart)
    return "practise-week"
  return "other"
}

export const bubbleSectionOf = (pathname: string) => {
  const path = withoutTrailingSlash(pathname)
  return isRecordsPath(path) ? RECORDS_PATH : path
}

const recordBubble = (answer: BubbleAnswer, dismissed: ReadonlySet<string>, here: RecordsTarget | null): Bubble => {
  const { day, week } = answer
  const dayHere = here?.kind === "day" && here.day === day?.period
  const weekHere = here?.kind === "week" && here.start === week?.start
  const dayOpen = day && !day.seen && !dayHere && !dismissed.has(day.id) ? day : null
  const weekOpen = week && !week.seen && !weekHere && !dismissed.has(week.id) ? week : null
  if (dayOpen && weekOpen && !dayOpen.empty) {
    return {
      kind: "both",
      day: { id: dayOpen.id, period: dayOpen.period },
      week: { id: weekOpen.id, start: weekOpen.start },
    }
  }
  if (dayOpen) return { kind: "day", id: dayOpen.id, period: dayOpen.period, empty: dayOpen.empty }
  if (weekOpen) return { kind: "week", id: weekOpen.id, start: weekOpen.start }
  return null
}

const reviewId = (day: string) => `review:${day}`
const practiseId = (start: string) => `practise:${start}`
const continueId = (slug: string) => `continue:${slug}`

export const bubbleOf = (
  { answer, review, practise, continuing, page, here, reading, today }: BubbleInputs,
  dismissed: ReadonlySet<string>,
): Bubble => {
  if (answer === undefined || review === undefined || practise === undefined || continuing === undefined) return null
  const goal: Bubble = answer && !answer.hasGoal && !dismissed.has(GOAL_BUBBLE) ? { kind: "goal" } : null
  if (page === "episode") return goal
  const reviewLeft = review?.planned ? review.left : 0
  if (page === "review" && reviewLeft > 0) return null

  const record = answer && recordBubble(answer, dismissed, here)
  if (record) return record
  if (reading) return null
  if (page !== "review" && reviewLeft > 0 && !dismissed.has(reviewId(today))) {
    return { kind: "review", day: today, left: reviewLeft, started: (review?.done ?? 0) > 0 }
  }
  if (goal) return goal
  if (page === "review") return null

  const lastWeeks = practise && practise.left > 0 && practise.start === lastWeekStart(today) ? practise : null
  if (lastWeeks) {
    if (page === "practise-week") return null
    if (!dismissed.has(practiseId(lastWeeks.start))) {
      return { kind: "practise", start: lastWeeks.start, left: lastWeeks.left }
    }
  }
  if (continuing && page !== "home" && !dismissed.has(continueId(continuing.slug))) {
    return { kind: "continue", slug: continuing.slug, name: continuing.name }
  }
  return null
}

export const bubbleIds = (bubble: Exclude<Bubble, null>) => {
  if (bubble.kind === "goal") return [GOAL_BUBBLE]
  if (bubble.kind === "both") return [bubble.day.id, bubble.week.id]
  if (bubble.kind === "review") return [reviewId(bubble.day)]
  if (bubble.kind === "practise") return [practiseId(bubble.start)]
  if (bubble.kind === "continue") return [continueId(bubble.slug)]
  return [bubble.id]
}

const unbroken = (text: string) => text.replaceAll(" ", "\u00a0")

const reviewText = (left: number, started: boolean) => {
  if (started)
    return left === 1
      ? "1 more question and you’re done for today!"
      : `${left} more questions and you’re done for today!`
  return left === 1 ? "Your question for today is ready!" : `Your ${left} questions for today are ready!`
}

export const bubbleText = (bubble: Exclude<Bubble, null>, today: string) => {
  if (bubble.kind === "goal") return "Set a goal for targeted tutoring."
  if (bubble.kind === "review") return reviewText(bubble.left, bubble.started)
  if (bubble.kind === "practise") {
    return bubble.left === 1
      ? "1 practice item from last week is waiting!"
      : `${bubble.left} practice items from last week are waiting!`
  }
  if (bubble.kind === "continue") return `Pick up ${bubble.name}`
  if (bubble.kind === "week") {
    if (bubble.start === lastWeekStart(today)) return "Look how much you learned last week!"
    return `Look how much you learned the week of ${unbroken(formatPeriod(bubble.start))}!`
  }
  if (bubble.kind === "both") return "Two summaries for you today. Happy reviewing!"
  const yesterday = localDayKey(addDays(dayFromKey(today), -1)) === bubble.period
  const day = unbroken(formatPeriod(bubble.period))
  if (bubble.empty) return yesterday ? "A quiet day yesterday" : `A quiet ${day}`
  return yesterday ? "Yesterday’s summary, fresh off the press!" : `I’ve got your ${day} summary for you!`
}

export const formatPeriod = (period: string) => {
  const date = dayFromKey(period)
  return `${MONTHS[date.getMonth()]} ${date.getDate()}`
}

export const formatMissedOn = (keys: readonly string[]) => {
  const sorted = [...keys].sort()
  let month = -1
  return sorted
    .map(key => {
      const date = dayFromKey(key)
      const label = date.getMonth() === month ? `${date.getDate()}` : `${MONTHS[date.getMonth()]} ${date.getDate()}`
      month = date.getMonth()
      return label
    })
    .join(", ")
}

export interface OverviewCard extends SenseRef {
  intervalDays: number
  suspended: boolean
}

const liveKeys = (units: readonly SenseRef[]) => new Set(units.map(unit => cardKey(unit.lemmaKey, unit.senseNo)))

const liveCards = (cards: readonly OverviewCard[], units: readonly SenseRef[]) => {
  const live = liveKeys(units)
  return cards.filter(card => !card.suspended && live.has(cardKey(card.lemmaKey, card.senseNo)))
}

export const liveTiers = (cards: readonly OverviewCard[], units: readonly SenseRef[]) =>
  new Map(liveCards(cards, units).map(card => [cardKey(card.lemmaKey, card.senseNo), tierOf(card.intervalDays)]))

export const practiseRows = (
  entries: readonly PractiseEntry[],
  tiers: ReadonlyMap<string, Tier>,
  names: ReadonlyMap<string, string>,
  done: ReadonlySet<string> = new Set(),
): PractiseRow[] =>
  entries.flatMap((entry): PractiseRow[] => {
    if (entry.kind === "pattern") {
      const members = entry.members.filter(member => names.has(cardKey(member.lemmaKey, member.senseNo)))
      if (members.length === 0) return []
      return [
        {
          profileId: entry.profileId,
          kind: "pattern",
          note: entry.note,
          memberCount: members.length,
          missedOn: entry.missedOn,
          done: done.has(entry.profileId),
        },
      ]
    }
    const key = cardKey(entry.lemmaKey, entry.senseNo)
    const expression = names.get(key)
    if (expression === undefined) return []
    return [
      {
        profileId: entry.profileId,
        kind: "expression",
        expression,
        tier: tiers.get(key) ?? null,
        reasons: entry.reasons,
        weakness: entry.weakness ?? null,
        done: done.has(entry.profileId),
      },
    ]
  })

const isString = (value: unknown): value is string => typeof value === "string"

const isSenseRef = (value: unknown): value is SenseRef =>
  typeof value === "object" &&
  value !== null &&
  isString((value as SenseRef).lemmaKey) &&
  Number.isInteger((value as SenseRef).senseNo)

const isEntry = (value: unknown): value is PractiseEntry => {
  if (typeof value !== "object" || value === null) return false
  const entry = value as Record<string, unknown>
  if (!isString(entry.profileId)) return false
  if (entry.kind === "pattern") {
    return (
      isString(entry.note) &&
      Array.isArray(entry.members) &&
      entry.members.every(isSenseRef) &&
      Array.isArray(entry.missedOn) &&
      entry.missedOn.every(isString)
    )
  }
  return (
    entry.kind === "expression" &&
    isString(entry.lemmaKey) &&
    Number.isInteger(entry.senseNo) &&
    Array.isArray(entry.reasons) &&
    entry.reasons.every(isString) &&
    (entry.weakness === undefined || entry.weakness === null || isWeakness(entry.weakness))
  )
}

const text = (value: unknown) => (isString(value) && value.trim() !== "" ? value : null)

const reviewSection = (value: unknown): ReviewSection | null => {
  if (typeof value !== "object" || value === null) return null
  const section = value as Record<string, unknown>
  const sentence = text(section.textZh)
  if (sentence === null) return null
  const rows = Array.isArray(section.rows)
    ? section.rows.flatMap((value): ReviewRow[] => {
        if (typeof value !== "object" || value === null) return []
        const row = value as Record<string, unknown>
        const zh = text(row.noteZh)
        return zh === null ? [] : [{ title: text(row.title), label: text(row.label), zh }]
      })
    : []
  return { text: sentence, rows }
}

const weekReview = (value: unknown): WeekReview | null => {
  if (typeof value !== "object" || value === null) return null
  const review = value as Record<string, unknown>
  return {
    lead: text(review.lead),
    activity: text(review.activity),
    patterns: reviewSection(review.patterns),
    progress: reviewSection(review.progress),
    focus: text(review.focus),
  }
}

const SHADOW_KINDS: readonly string[] = ["dropped", "ending", "sound", "unclear"]

const isShadowLine = (value: unknown): value is ShadowLineRef => {
  if (typeof value !== "object" || value === null) return false
  const line = value as Record<string, unknown>
  return isString(line.slug) && isString(line.sentence) && (line.zh === null || isString(line.zh))
}

const shadowWords = (value: unknown): ShadowWord[] => {
  if (typeof value !== "object" || value === null) return []
  const words = (value as { words?: unknown }).words
  if (!Array.isArray(words)) return []
  return words.flatMap((value): ShadowWord[] => {
    if (typeof value !== "object" || value === null) return []
    const entry = value as Record<string, unknown>
    const lines = Array.isArray(entry.lines) ? entry.lines.filter(isShadowLine) : []
    if (!isString(entry.word) || !isString(entry.kind) || !SHADOW_KINDS.includes(entry.kind) || lines.length === 0)
      return []
    return [
      {
        word: entry.word,
        noteZh: isString(entry.noteZh) ? entry.noteZh : "",
        kind: entry.kind as ShadowKind,
        sound: isString(entry.sound) && entry.sound !== "" ? entry.sound : null,
        lines,
      },
    ]
  })
}

export const shadowPhrase = (kind: ShadowKind, sound: string | null) => {
  if (sound === null || kind === "unclear") return "Not clear overall"
  const shown = PHONETIC.test(sound) ? null : `“${sound}”`
  if (kind === "dropped") return shown ? `Drops the ${shown}` : "Drops a syllable"
  if (kind === "ending") return shown ? `Misses the ${shown} at the end` : "Misses the end"
  return shown ? `The ${shown} is unclear` : "One sound is unclear"
}

export const parseOverviewBody = (value: unknown): OverviewBody | null => {
  if (typeof value !== "object" || value === null) return null
  const body = value as Record<string, unknown>
  const summary =
    Array.isArray(body.summary) && body.summary.every(isString) && body.summary.length > 0 ? body.summary : null
  const practise = Array.isArray(body.practise) ? body.practise.filter(isEntry) : []
  return { summary, review: weekReview(body.review), practise, shadow: shadowWords(body.shadow) }
}

export const MAX_GOAL_LENGTH = 300

export const parseGoal = (value: unknown): string | null => {
  if (typeof value !== "object" || value === null) return null
  const text = (value as { text?: unknown }).text
  if (typeof text !== "string") return null
  const trimmed = text.trim()
  return trimmed.length > MAX_GOAL_LENGTH ? null : trimmed
}
