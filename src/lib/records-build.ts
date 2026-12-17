import { isRecord } from "../../shared/guards.ts"
import { isWeakness } from "../../shared/weakness.ts"
import { addDays, dayFromKey, localDayKey, startOfWeek } from "./finished-grid"
import { MIN_LISTENING_SECONDS } from "./listening"
import type { CalendarDay, DayEpisodeRow, DayNext, DaySection, DaySections, LearnedPoint, WeekBars } from "./records"
import { isDayKey } from "./records"

export interface CompletionRow {
  slug: string
  at: string
}

export interface ListenedRow {
  slug: string
  seconds: number
  last: number
}

export const dayEpisodes = (
  completions: readonly CompletionRow[],
  listened: readonly ListenedRow[],
): DayEpisodeRow[] => {
  const heard = new Map(listened.map(row => [row.slug, row]))
  const total = listened.reduce((sum, row) => sum + row.seconds, 0)
  const episodes: DayEpisodeRow[] = []
  const seen = new Set<string>()

  for (const { slug } of [...completions].sort((a, b) => Date.parse(b.at) - Date.parse(a.at))) {
    if (seen.has(slug)) continue
    seen.add(slug)
    episodes.push({ slug, seconds: heard.get(slug)?.seconds ?? 0, finished: true })
  }

  const ranked = [...listened].sort((a, b) => b.seconds - a.seconds || b.last - a.last)
  const longest = episodes.length === 0 && total >= MIN_LISTENING_SECONDS ? ranked[0]?.slug : null
  for (const row of ranked) {
    if (seen.has(row.slug) || (row.seconds < MIN_LISTENING_SECONDS && row.slug !== longest)) continue
    seen.add(row.slug)
    episodes.push({ slug: row.slug, seconds: row.seconds, finished: false })
  }
  return episodes
}

export const briefListens = (episodes: readonly DayEpisodeRow[], listened: readonly ListenedRow[]): DayEpisodeRow[] => {
  const shown = new Set(episodes.map(episode => episode.slug))
  return listened
    .filter(row => !shown.has(row.slug))
    .sort((a, b) => b.seconds - a.seconds || b.last - a.last)
    .map(row => ({ slug: row.slug, seconds: Math.round(row.seconds), finished: false }))
}

export const mondayOf = (day: string) => localDayKey(startOfWeek(dayFromKey(day)))

export const weekDays = (start: string) =>
  Array.from({ length: 7 }, (_, offset) => localDayKey(addDays(dayFromKey(start), offset)))

const LEARNED_WEEKS_MAX = 8

export const learnedSeries = (
  firstDays: readonly string[],
  since: string | null,
  start: string,
): LearnedPoint[] | null => {
  if (since === null) return null
  const last = mondayOf(start)
  const points: LearnedPoint[] = []
  for (let monday = mondayOf(since); monday <= last; monday = localDayKey(addDays(dayFromKey(monday), 7))) {
    const end = localDayKey(addDays(dayFromKey(monday), 6))
    points.push({ start: monday, total: firstDays.filter(day => day <= end).length })
  }
  return points.length < 2 ? null : points.slice(-LEARNED_WEEKS_MAX)
}

export const plural = (count: number, noun: string) => (count === 1 ? noun : `${noun}s`)

export interface CalendarRows {
  listening: { day: string; slug: string; seconds: number; last: string }[]
  completions: { day: string; slug: string; at: string }[]
  review: { day: string; reviewed: number; learned: number }[]
  saved: { day: string; count: number }[]
  explained: { day: string; count: number }[]
  asked: { day: string; count: number }[]
  practised: { day: string; count: number }[]
  shadowed: ShadowedRow[]
}

export interface ShadowedRow {
  day: string
  slug: string
  sentence: string
}

export const countShadowed = (rows: readonly ShadowedRow[]) =>
  new Set(rows.map(row => JSON.stringify([row.slug, row.sentence]))).size

const emptyDay = (): CalendarDay => ({
  episodes: [],
  listenedSeconds: 0,
  reviewed: 0,
  learned: 0,
  saved: 0,
  explained: 0,
  asked: 0,
  practised: 0,
  shadowed: 0,
})

export const buildCalendar = (rows: CalendarRows) => {
  const days: Record<string, CalendarDay> = {}
  const dayOf = (key: string) => (days[key] ??= emptyDay())
  const listened = new Map<string, ListenedRow[]>()
  const finished = new Map<string, CompletionRow[]>()

  for (const row of rows.listening) {
    if (row.seconds <= 0) continue
    dayOf(row.day).listenedSeconds += row.seconds
    listened.set(row.day, [
      ...(listened.get(row.day) ?? []),
      { slug: row.slug, seconds: row.seconds, last: Date.parse(row.last) },
    ])
  }
  for (const row of rows.completions) {
    dayOf(row.day)
    finished.set(row.day, [...(finished.get(row.day) ?? []), { slug: row.slug, at: row.at }])
  }
  for (const row of rows.review) {
    const day = dayOf(row.day)
    day.reviewed = row.reviewed
    day.learned = row.learned
  }
  for (const row of rows.saved) dayOf(row.day).saved = row.count
  for (const row of rows.explained) dayOf(row.day).explained = row.count
  for (const row of rows.asked) dayOf(row.day).asked = row.count
  for (const row of rows.practised) dayOf(row.day).practised = row.count
  for (const key of new Set(rows.shadowed.map(row => row.day)))
    dayOf(key).shadowed = countShadowed(rows.shadowed.filter(row => row.day === key))

  const weeks: Record<string, WeekBars> = {}
  for (const [key, day] of Object.entries(days)) {
    day.listenedSeconds = Math.round(day.listenedSeconds)
    day.episodes = dayEpisodes(finished.get(key) ?? [], listened.get(key) ?? []).map(episode => ({
      ...episode,
      seconds: Math.round(episode.seconds),
    }))
    const week = (weeks[mondayOf(key)] ??= { listenedSeconds: 0, reviewed: 0, learned: 0 })
    week.listenedSeconds += day.listenedSeconds
    week.reviewed += day.reviewed
    week.learned += day.learned
  }
  return { days, weeks }
}

const isString = (value: unknown): value is string => typeof value === "string"

export interface ParsedDayNote {
  empty: boolean
  comment: string[] | null
  lead: string | null
  sections: DaySections | null
  next: DayNext | null
}

const text = (value: unknown) => (isString(value) && value.trim() !== "" ? value : null)

const daySection = (value: unknown): DaySection | null => {
  if (!isRecord(value) || !Array.isArray(value.rows)) return null
  const rows = value.rows.flatMap(row => {
    if (!isRecord(row)) return []
    const zh = text(row.zh)
    return zh === null ? [] : [{ title: text(row.title), label: text(row.label), zh }]
  })
  return rows.length > 0 ? { text: text(value.text), rows } : null
}

const dayNext = (value: unknown): DayNext | null => {
  if (!isRecord(value) || !isRecord(value.item)) return null
  const said = text(value.textZh)
  const label = text(value.label)
  const from: DayNext["from"] | null = value.from === "list" || value.from === "off" ? value.from : null
  if (said === null || label === null || from === null) return null
  const { item } = value
  const overviewId = text(value.overviewId)
  if (from === "list" && overviewId === null) return null
  const base = { text: said, from, overviewId: from === "list" ? overviewId : null, label, zh: text(value.zh) }
  if (item.kind === "shadow") {
    const word = text(item.word)
    return word === null ? null : { ...base, item: { kind: "shadow", word } }
  }
  const expression = text(item.expression)
  if (item.kind !== "expression" || expression === null) return null
  return {
    ...base,
    item: {
      kind: "expression",
      profileId: text(item.profileId),
      expression,
      weakness: isWeakness(item.weakness) ? item.weakness : null,
    },
  }
}

export const parseDayNote = (value: unknown): ParsedDayNote | null => {
  if (!isRecord(value)) return null
  const comment =
    Array.isArray(value.comment) && value.comment.length > 0 && value.comment.every(isString) ? value.comment : null
  const sections = isRecord(value.sections)
    ? {
        remember: daySection(value.sections.remember),
        gotIt: daySection(value.sections.gotIt),
        comeBack: daySection(value.sections.comeBack),
      }
    : null
  return {
    empty: value.empty === true,
    comment,
    lead: text(value.lead),
    sections: sections && Object.values(sections).some(section => section !== null) ? sections : null,
    next: dayNext(value.next),
  }
}

export const parseWeek = (value: unknown): { start: string; end: string } | null => {
  if (!isRecord(value) || !isRecord(value.week)) return null
  const { start, end } = value.week
  return isDayKey(start) && isDayKey(end) ? { start, end } : null
}

type NoteRow = Record<string, unknown>

export const latestNotes = (dayRow: NoteRow | undefined, weekRow: NoteRow | undefined) => {
  const dayNote = dayRow ? parseDayNote(dayRow.body) : null
  const week = weekRow ? parseWeek(weekRow.body) : null
  return {
    latestDay:
      dayRow && dayNote
        ? { id: String(dayRow.id), day: String(dayRow.period), seen: dayRow.seen_at !== null, empty: dayNote.empty }
        : null,
    latestWeek:
      weekRow && week
        ? { id: String(weekRow.id), seen: weekRow.seen_at !== null, start: week.start, end: week.end }
        : null,
  }
}
