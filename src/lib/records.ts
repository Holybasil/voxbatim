import type { Weakness } from "../../shared/weakness.ts"
import { MIN_LISTENING_SECONDS } from "./listening"
import type { PractiseRow, ReviewRow, WeekReview } from "./mentor-overview"
import type { Summary } from "./review-grade"
import type { DayDetail, TierCounts } from "./review-history"
import type { PractiseWord } from "./shadow-practice"

export const DAY_KEY = /^\d{4}-\d{2}-\d{2}$/

export interface DayEpisodeRow {
  slug: string
  seconds: number
  finished: boolean
}

export interface CalendarDay {
  episodes: DayEpisodeRow[]
  listenedSeconds: number
  reviewed: number
  learned: number
  saved: number
  explained: number
  asked: number
  practised: number
  shadowed: number
}

export interface WeekBars {
  listenedSeconds: number
  reviewed: number
  learned: number
}

export interface NoteState {
  id: string
  seen: boolean
}

export interface RecordsCalendar {
  today: string
  days: Record<string, CalendarDay>
  weeks: Record<string, WeekBars>
  latestDay: (NoteState & { day: string; empty: boolean }) | null
  latestWeek: (NoteState & { start: string; end: string }) | null
  tiers?: TierCounts
}

export interface SavedRow {
  id: string
  expression: string
  senseZh: string | null
  slug: string
  lemmaKey: string | null
}

export interface ExplainedRow {
  slug: string
  sentenceText: string
  translation: string | null
  marks: string[]
}

export interface DaySection {
  text: string | null
  rows: ReviewRow[]
}

export interface DaySections {
  remember: DaySection | null
  gotIt: DaySection | null
  comeBack: DaySection | null
}

export type DayNextItem =
  | { kind: "expression"; profileId: string | null; expression: string; weakness: Weakness | null }
  | { kind: "shadow"; word: string }

export interface DayNext {
  text: string
  from: "list" | "off"
  overviewId: string | null
  item: DayNextItem
  label: string
  zh: string | null
}

export interface PractiseList {
  overviewId: string
  period: string
  week: string
  practise: PractiseRow[]
  shadow: Required<PractiseWord>[]
}

export interface DayNote extends NoteState {
  comment: string[] | null
  lead: string | null
  sections: DaySections | null
  next: DayNext | null
  list: PractiseList | null
}

export interface RecordsDay {
  day: string
  empty: boolean
  listenedSeconds: number
  episodes: DayEpisodeRow[]
  brief?: DayEpisodeRow[]
  review: DayDetail
  saved: SavedRow[]
  explained: ExplainedRow[]
  shadowed: number
  note: DayNote | null
  sessionSummary: Summary | null
}

export interface WeekNote extends NoteState {
  overviewId: string
  period: string
  summary: string[] | null
  review: WeekReview | null
  learned: LearnedPoint[] | null
  practise: PractiseRow[]
  shadow: Required<PractiseWord>[]
}

export interface RecordsWeek {
  start: string
  end: string
  practisedDays: number
  listenedSeconds: number
  episodes: DayEpisodeRow[]
  brief?: DayEpisodeRow[]
  reviewed: number
  learned: number
  review: DayDetail
  saved: number
  explained: number
  shadowed: number
  note: WeekNote | null
}

export interface LearnedPoint {
  start: string
  total: number
}

export type RecordsTarget = { kind: "day"; day: string } | { kind: "week"; start: string }

export const isTimeZone = (value: unknown): value is string => {
  if (typeof value !== "string" || value.length === 0 || value.length > 64) return false
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: value })
    return true
  } catch {
    return false
  }
}

export const isDayKey = (value: unknown): value is string => typeof value === "string" && DAY_KEY.test(value)

export const dayIsEmpty = (day: CalendarDay) =>
  day.listenedSeconds <= 0 &&
  day.reviewed === 0 &&
  day.saved === 0 &&
  day.explained === 0 &&
  day.asked === 0 &&
  day.practised === 0 &&
  day.shadowed === 0 &&
  !day.episodes.some(episode => episode.finished)

export const statsListens = (episodes: readonly DayEpisodeRow[], brief: readonly DayEpisodeRow[] = []) => {
  const long = (episode: DayEpisodeRow) => episode.finished || episode.seconds >= MIN_LISTENING_SECONDS
  return {
    listed: episodes.filter(long),
    brief: [...episodes.filter(episode => !long(episode)), ...brief].sort((a, b) => b.seconds - a.seconds),
  }
}
