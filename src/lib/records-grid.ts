import { MONTHS, addDays, dayFromKey, localDayKey, startOfWeek } from "./finished-grid"
import {
  type CalendarDay,
  type RecordsCalendar,
  type RecordsDay,
  type RecordsTarget,
  type WeekBars,
  dayIsEmpty,
} from "./records"

export interface GridDay {
  key: string
  data: CalendarDay | null
  isToday: boolean
  isFuture: boolean
  selectable: boolean
  outside?: boolean
}

export interface GridWeek {
  key: string
  monthLabel: string | null
  days: GridDay[]
  bars: WeekBars | null
  isCurrent: boolean
  selectable: boolean
  elsewhere?: boolean
}

export interface BarHeights {
  listened: number
  reviewed: number
  learned: number
}

export type CellRef = { kind: "day"; key: string } | { kind: "week"; key: string }

type Calendar = Pick<RecordsCalendar, "days" | "weeks" | "latestDay" | "latestWeek">

export const mondayOf = (key: string) => localDayKey(startOfWeek(dayFromKey(key)))

export const savedOn = (createdAt: string, target: RecordsTarget) => {
  const at = new Date(createdAt)
  if (Number.isNaN(at.getTime())) return false
  const day = localDayKey(at)
  if (target.kind === "day") return day === target.day
  return day >= target.start && day <= localDayKey(addDays(dayFromKey(target.start), 6))
}

const hasActivity = (day: CalendarDay | undefined) => day !== undefined && !dayIsEmpty(day)

const hasBars = (bars: WeekBars | undefined) =>
  bars !== undefined && (bars.listenedSeconds > 0 || bars.reviewed > 0 || bars.learned > 0)

const pastDays = (calendar: Calendar | undefined, today: string): string[] => {
  if (!calendar) return []
  const keys = new Set(Object.keys(calendar.days).filter(key => key < today && hasActivity(calendar.days[key])))
  if (calendar.latestDay && calendar.latestDay.day < today) keys.add(calendar.latestDay.day)
  return [...keys].sort()
}

export const selectableDays = (calendar: Calendar | undefined, today: string): string[] =>
  calendar ? [...pastDays(calendar, today), today] : []

export const hasNoRecords = (calendar: Calendar) =>
  calendar.latestDay === null &&
  calendar.latestWeek === null &&
  !Object.values(calendar.days).some(hasActivity) &&
  !Object.values(calendar.weeks).some(hasBars)

const yesterdayOf = (today: string) => localDayKey(addDays(dayFromKey(today), -1))

export const isYesterday = (day: string, today: string) => yesterdayOf(today) === day

export const summaryPending = (day: Pick<RecordsDay, "day" | "empty" | "note">, today: string) =>
  !day.empty && day.note === null && isYesterday(day.day, today)

const PENDING_UNTIL_HOUR = 5

const yesterdayPending = (calendar: Calendar, today: string, now: Date) => {
  if (now.getHours() >= PENDING_UNTIL_HOUR) return false
  const yesterday = yesterdayOf(today)
  const written = calendar.latestDay !== null && calendar.latestDay.day >= yesterday
  return !written && hasActivity(calendar.days[yesterday])
}

export const selectableWeeks = (calendar: Calendar | undefined, today: string): string[] => {
  if (!calendar) return []
  const current = mondayOf(today)
  const keys = new Set(Object.keys(calendar.weeks).filter(key => key < current && hasBars(calendar.weeks[key])))
  for (const key of pastDays(calendar, today)) {
    const monday = mondayOf(key)
    if (monday < current) keys.add(monday)
  }
  if (calendar.latestWeek && calendar.latestWeek.start < current) keys.add(calendar.latestWeek.start)
  return [...keys].sort()
}

export const savedTarget = (calendar: Calendar | undefined, today: string): RecordsTarget | null => {
  if (!calendar) return null
  const current = mondayOf(today)
  const saved = Object.keys(calendar.days)
    .filter(key => calendar.days[key].saved > 0 && key <= today)
    .sort()
  const day = saved.filter(key => mondayOf(key) === current).at(-1)
  if (day) return { kind: "day", day }
  const start = saved.at(-1)
  return start ? { kind: "week", start: mondayOf(start) } : null
}

export const isLatestWeek = (calendar: Calendar | undefined, today: string, start: string) =>
  selectableWeeks(calendar, today).at(-1) === start

export const buildRecordsGrid = (calendar: Calendar | undefined, today: string, columns: number): GridWeek[] => {
  const todayDate = dayFromKey(today)
  const currentWeek = startOfWeek(todayDate)
  const currentKey = localDayKey(currentWeek)
  const days = new Set(selectableDays(calendar, today))
  const weeks = new Set(selectableWeeks(calendar, today))
  const span = addDays(currentWeek, -(Math.max(1, Math.floor(columns)) - 1) * 7)
  const earliest = [...days, ...weeks].sort()[0]
  const first = earliest ? startOfWeek(dayFromKey(earliest)) : span
  const firstWeek = first < span ? first : span

  const grid: GridWeek[] = []
  let previousMonth = -1
  for (let cursor = firstWeek; cursor <= currentWeek; cursor = addDays(cursor, 7)) {
    const key = localDayKey(cursor)
    const month = cursor.getMonth()
    grid.push({
      key,
      monthLabel: month === previousMonth ? null : MONTHS[month],
      days: Array.from({ length: 7 }, (_, offset) => {
        const dayKey = localDayKey(addDays(cursor, offset))
        return {
          key: dayKey,
          data: calendar?.days[dayKey] ?? null,
          isToday: dayKey === today,
          isFuture: dayKey > today,
          selectable: days.has(dayKey),
        }
      }),
      bars: calendar?.weeks[key] ?? null,
      isCurrent: key === currentKey,
      selectable: weeks.has(key),
    })
    previousMonth = month
  }
  return grid
}

export const weekBarHeights = (bars: readonly (WeekBars | null)[]): (BarHeights | null)[] => {
  const max = (pick: (week: WeekBars) => number) =>
    Math.max(0, ...bars.map(week => (week ? Math.max(0, pick(week)) : 0)))
  const top = {
    listened: max(week => week.listenedSeconds),
    reviewed: max(week => week.reviewed),
    learned: max(week => week.learned),
  }
  const share = (value: number, limit: number) => (limit > 0 && value > 0 ? Math.min(1, value / limit) : 0)
  return bars.map(week =>
    week
      ? {
          listened: share(week.listenedSeconds, top.listened),
          reviewed: share(week.reviewed, top.reviewed),
          learned: share(week.learned, top.learned),
        }
      : null,
  )
}

export const neighboursOf = (keys: readonly string[], key: string) => ({
  previous: keys.filter(other => other < key).at(-1) ?? null,
  next: keys.find(other => other > key) ?? null,
})

export const targetKey = (target: RecordsTarget) => (target.kind === "day" ? target.day : target.start)

export const targetMonth = (target: RecordsTarget): MonthRef =>
  monthOf(target.kind === "day" ? target.day : localDayKey(addDays(dayFromKey(target.start), 6)))

export const targetId = (target: RecordsTarget) => `${target.kind}:${targetKey(target)}`

export const sameTarget = (a: RecordsTarget | null, b: RecordsTarget | null) =>
  a !== null && b !== null && targetId(a) === targetId(b)

export const stepTargets = (calendar: Calendar | undefined, today: string, target: RecordsTarget) => {
  const keys = target.kind === "day" ? selectableDays(calendar, today) : selectableWeeks(calendar, today)
  const { previous, next } = neighboursOf(keys, targetKey(target))
  const wrap = (key: string | null): RecordsTarget | null =>
    key === null ? null : target.kind === "day" ? { kind: "day", day: key } : { kind: "week", start: key }
  return { previous: wrap(previous), next: wrap(next) }
}

interface LatestRecords {
  day: { day: string; seen: boolean; empty: boolean } | null
  week: { start: string; seen: boolean } | null
}

const unseenTarget = ({ day, week }: LatestRecords, today: string, withEmpty: boolean): RecordsTarget | null => {
  if (day && !day.seen && (withEmpty || !day.empty) && day.day < today) return { kind: "day", day: day.day }
  if (week && !week.seen && week.start < mondayOf(today)) return { kind: "week", start: week.start }
  return null
}

export const answerUnseen = (
  answer: {
    day: { period: string; seen: boolean; empty: boolean } | null
    week: { start: string; seen: boolean } | null
  },
  today: string,
  withEmpty = false,
) => unseenTarget({ day: answer.day && { ...answer.day, day: answer.day.period }, week: answer.week }, today, withEmpty)

export const calendarUnseen = (calendar: Calendar, today: string) =>
  unseenTarget({ day: calendar.latestDay, week: calendar.latestWeek }, today, false)

export const defaultTarget = (
  calendar: Calendar | undefined,
  today: string,
  now = new Date(),
): RecordsTarget | null => {
  if (!calendar) return null
  const unseen = unseenTarget({ day: calendar.latestDay, week: calendar.latestWeek }, today, true)
  if (unseen) return unseen
  if (yesterdayPending(calendar, today, now)) return { kind: "day", day: yesterdayOf(today) }
  if (pastDays(calendar, today).length === 0 && selectableWeeks(calendar, today).length === 0) return null
  return { kind: "day", day: today }
}

export interface MonthRef {
  year: number
  month: number
}

export const monthOf = (key: string): MonthRef => {
  const date = dayFromKey(key)
  return { year: date.getFullYear(), month: date.getMonth() }
}

export const monthIndex = ({ year, month }: MonthRef) => year * 12 + month

export const addMonths = (ref: MonthRef, count: number): MonthRef => {
  const index = monthIndex(ref) + count
  return { year: Math.floor(index / 12), month: ((index % 12) + 12) % 12 }
}

const emptyWeek = (key: string, today: string): GridWeek => ({
  key,
  monthLabel: null,
  days: Array.from({ length: 7 }, (_, offset) => {
    const dayKey = localDayKey(addDays(dayFromKey(key), offset))
    return { key: dayKey, data: null, isToday: dayKey === today, isFuture: dayKey > today, selectable: false }
  }),
  bars: null,
  isCurrent: key === mondayOf(today),
  selectable: false,
})

export const monthWeeks = (grid: readonly GridWeek[], ref: MonthRef, today: string): GridWeek[] => {
  const known = new Map(grid.map(week => [week.key, week]))
  const last = new Date(ref.year, ref.month + 1, 0)
  const weeks: GridWeek[] = []
  for (let cursor = startOfWeek(new Date(ref.year, ref.month, 1)); cursor <= last; cursor = addDays(cursor, 7)) {
    const key = localDayKey(cursor)
    const week = known.get(key) ?? emptyWeek(key, today)
    const elsewhere = addDays(cursor, 6).getMonth() !== ref.month
    weeks.push({
      ...week,
      selectable: week.selectable && !elsewhere,
      elsewhere,
      days: week.days.map(day => {
        const outside = dayFromKey(day.key).getMonth() !== ref.month
        return outside ? { ...day, selectable: false, outside } : { ...day, outside }
      }),
    })
  }
  return weeks
}

export const formatDayKey = (key: string) => {
  const date = dayFromKey(key)
  return { month: MONTHS[date.getMonth()], day: date.getDate() }
}

export const formatWeekRange = (start: string) => {
  const first = dayFromKey(start)
  const last = addDays(first, 6)
  const from = `${MONTHS[first.getMonth()]} ${first.getDate()}`
  const to = last.getMonth() === first.getMonth() ? `${last.getDate()}` : `${MONTHS[last.getMonth()]} ${last.getDate()}`
  return `${from} – ${to}`
}

const locate = (grid: readonly GridWeek[], cell: CellRef) => {
  const column = grid.findIndex(week =>
    cell.kind === "week" ? week.key === cell.key : week.days.some(day => day.key === cell.key),
  )
  const row = cell.kind === "week" || column === -1 ? 7 : grid[column].days.findIndex(day => day.key === cell.key)
  return { column, row }
}

const cellAt = (grid: readonly GridWeek[], column: number, row: number): CellRef | null => {
  const week = grid[column]
  if (!week) return null
  if (row === 7) return week.selectable ? { kind: "week", key: week.key } : null
  const day = week.days[row]
  return day?.selectable ? { kind: "day", key: day.key } : null
}

const firstOf = (indices: readonly number[], pick: (index: number) => CellRef | null) => {
  for (const index of indices) {
    const cell = pick(index)
    if (cell) return cell
  }
  return null
}

const range = (from: number, to: number) => {
  const step = from <= to ? 1 : -1
  return Array.from({ length: Math.abs(to - from) + 1 }, (_, offset) => from + offset * step)
}

export const moveInGrid = (grid: readonly GridWeek[], from: CellRef, key: string): CellRef | null => {
  const { column, row } = locate(grid, from)
  if (column === -1 || row === -1) return null
  const last = grid.length - 1
  const inRow = (index: number) => cellAt(grid, index, row)
  const inColumn = (index: number) => cellAt(grid, column, index)

  switch (key) {
    case "ArrowLeft":
      return column === 0 ? null : firstOf(range(column - 1, 0), inRow)
    case "ArrowRight":
      return column === last ? null : firstOf(range(column + 1, last), inRow)
    case "Home":
      return firstOf(range(0, last), inRow)
    case "End":
      return firstOf(range(last, 0), inRow)
    case "ArrowUp":
      return row === 0 ? null : firstOf(range(row - 1, 0), inColumn)
    case "ArrowDown":
      return row === 7 ? null : firstOf(range(row + 1, 7), inColumn)
    default:
      return null
  }
}

export const GRID_KEYS = new Set(["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End"])
