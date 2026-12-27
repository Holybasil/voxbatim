import type { LibraryFiles } from "./library-files"
import { type ReviewRow, type ReviewSection, WEAKNESS_NAMES, shadowPhrase } from "./mentor-overview"
import type { ConfusableGroup } from "./mentor-page-context"
import { rowLabel } from "./practice-flow"
import type { DayEpisodeRow, DaySection, RecordsDay, RecordsTarget, RecordsWeek, SavedRow } from "./records"
import type { DayDetail, DayExpression } from "./review-history"

export interface RecordsPage {
  period: { day: string } | { week_from: string; week_to: string }
  listened_minutes: number
  episodes: { episode: string; minutes: number; finished: boolean }[]
  practised_days?: number
  lines_shadowed: number
  reviewed: { missed_on_first_try: string[]; right_on_first_try: string[]; learned: number | null }
  saved: { expression: string; meaning_zh: string | null; episode: string }[]
  explained?: { episode: string; line: string; translation: string | null; marked: string[] }[]
  summary: string[] | null
  notes?: Record<string, { said: string | null; rows: string[] } | string>
  next_step?: { said: string; item: string; label: string; why: string | null; on_last_weeks_list: boolean } | null
  week_review?: Record<string, string | { said: string; rows: string[] } | null>
  review_summary?: string | null
  practise_next?: string[]
  shadowing_next?: { word: string; note: string }[]
  easy_to_mix_up: ConfusableGroup[]
}

type NameOf = (slug: string) => string
type TranslationOf = LibraryFiles["translationOf"]

const minutes = (seconds: number) => Math.round(seconds / 60)

const label = (expression: DayExpression) =>
  expression.senseZh ? `${expression.expression} (${expression.senseZh})` : expression.expression

export const reviewed = (detail: DayDetail): RecordsPage["reviewed"] => {
  const all = [...detail.fresh, ...detail.reviewed]
  const learned =
    detail.learnedFresh === null && detail.learnedReviewed === null
      ? null
      : (detail.learnedFresh ?? 0) + (detail.learnedReviewed ?? 0)
  return {
    missed_on_first_try: all.filter(expression => !expression.right).map(label),
    right_on_first_try: all.filter(expression => expression.right).map(label),
    learned,
  }
}

const episodes = (rows: readonly DayEpisodeRow[], nameOf: NameOf) =>
  rows.map(row => ({ episode: nameOf(row.slug), minutes: minutes(row.seconds), finished: row.finished }))

const rowText = (row: ReviewRow) =>
  `${[row.title, row.label].filter(part => part !== null).join(" · ")}${row.title || row.label ? ": " : ""}${row.zh}`

const DAY_SECTION_NAMES = {
  remember: "worth_remembering",
  gotIt: "got_it_today",
  comeBack: "come_back_to_these",
} as const

const dayNotes = (day: RecordsDay) => {
  const sections = day.note?.sections
  if (!sections && !day.note?.lead) return undefined
  const notes: Record<string, { said: string | null; rows: string[] } | string> = {}
  if (day.note?.lead) notes.opening = day.note.lead
  if (sections)
    for (const [key, name] of Object.entries(DAY_SECTION_NAMES)) {
      const section: DaySection | null = sections[key as keyof typeof DAY_SECTION_NAMES]
      if (section) notes[name] = { said: section.text, rows: section.rows.map(rowText) }
    }
  return notes
}

const weekSection = (section: ReviewSection | null) =>
  section && { said: section.text, rows: section.rows.map(rowText) }

const saved = (rows: readonly SavedRow[], nameOf: NameOf) =>
  rows.map(row => ({ expression: row.expression, meaning_zh: row.senseZh, episode: nameOf(row.slug) }))

export const recordsPage = (
  input:
    | { target: Extract<RecordsTarget, { kind: "day" }>; day: RecordsDay }
    | { target: Extract<RecordsTarget, { kind: "week" }>; week: RecordsWeek; saved: SavedRow[] },
  nameOf: NameOf,
  groups: ConfusableGroup[],
  translationOf: TranslationOf,
): RecordsPage => {
  if ("day" in input) {
    const { day } = input
    return {
      period: { day: day.day },
      listened_minutes: minutes(day.listenedSeconds),
      episodes: episodes(day.episodes, nameOf),
      lines_shadowed: day.shadowed,
      reviewed: reviewed(day.review),
      saved: saved(day.saved, nameOf),
      explained: day.explained.map(row => ({
        episode: nameOf(row.slug),
        line: row.sentenceText,
        translation: translationOf(row.slug, row.sentenceText),
        marked: row.marks,
      })),
      summary: day.note?.comment ?? null,
      ...(day.note?.sections || day.note?.lead ? { notes: dayNotes(day) } : {}),
      ...(day.note?.next
        ? {
            next_step: {
              said: day.note.next.text,
              item: day.note.next.item.kind === "shadow" ? day.note.next.item.word : day.note.next.item.expression,
              label: day.note.next.label,
              why: day.note.next.zh,
              on_last_weeks_list: day.note.next.from === "list",
            },
          }
        : {}),
      review_summary: day.sessionSummary?.overview_zh ?? null,
      easy_to_mix_up: groups,
    }
  }
  const { week } = input
  return {
    period: { week_from: week.start, week_to: week.end },
    listened_minutes: minutes(week.listenedSeconds),
    episodes: episodes(week.episodes, nameOf),
    practised_days: week.practisedDays,
    lines_shadowed: week.shadowed,
    reviewed: reviewed(week.review),
    saved: saved(input.saved, nameOf),
    summary: week.note?.summary ?? null,
    ...(week.note?.review
      ? {
          week_review: {
            lead: week.note.review.lead,
            learning_activity: week.note.review.activity,
            learning_patterns: weekSection(week.note.review.patterns),
            progress: weekSection(week.note.review.progress),
            next_focus: week.note.review.focus,
          },
        }
      : {}),
    practise_next: (week.note?.practise ?? []).map(row =>
      row.kind === "expression" && row.weakness ? `${row.expression} (${WEAKNESS_NAMES[row.weakness]})` : rowLabel(row),
    ),
    shadowing_next: (week.note?.shadow ?? []).map(entry => ({
      word: entry.word,
      note: entry.noteZh || shadowPhrase(entry.kind, entry.sound),
    })),
    easy_to_mix_up: groups,
  }
}
