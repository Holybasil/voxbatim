import { dayFromKey, localDayKey } from "./finished-grid"
import { type RecordsCalendar, type RecordsTarget, isDayKey } from "./records"
import { mondayOf, selectableDays, selectableWeeks } from "./records-grid"

export const RECORDS_PATH = "/records"

export const withoutTrailingSlash = (pathname: string) =>
  pathname.length > 1 ? pathname.replace(/\/+$/, "") : pathname

export const RECORDS_TABS = ["summary", "saved", "reviewed"] as const

export const PRACTISE_NEXT_HASH = "records-practise-next"

export type RecordsTab = (typeof RECORDS_TABS)[number]

export const isRecordsTab = (value: unknown): value is RecordsTab =>
  typeof value === "string" && (RECORDS_TABS as readonly string[]).includes(value)

export const recordsPath = (target: RecordsTarget, tab: RecordsTab) =>
  target.kind === "day" ? `${RECORDS_PATH}/${target.day}/${tab}` : `${RECORDS_PATH}/week/${target.start}/${tab}`

export const isRecordsPath = (pathname: string) => pathname === RECORDS_PATH || pathname.startsWith(`${RECORDS_PATH}/`)

const segments = (pathname: string) => pathname.slice(RECORDS_PATH.length).split("/").filter(Boolean)

export const tabFromPath = (pathname: string): RecordsTab | null => {
  if (!isRecordsPath(pathname)) return null
  const last = segments(pathname).at(-1)
  return isRecordsTab(last) ? last : null
}

const realDay = (key: string | undefined): key is string => isDayKey(key) && localDayKey(dayFromKey(key)) === key

const namedTarget = (pathname: string): RecordsTarget | null => {
  if (!isRecordsPath(pathname)) return null
  const all = segments(pathname)
  const last = all.at(-1)
  const parts = isRecordsTab(last) ? all.slice(0, -1) : all
  if (parts.length === 1 && realDay(parts[0])) return { kind: "day", day: parts[0] }
  if (parts.length === 2 && parts[0] === "week" && realDay(parts[1])) return { kind: "week", start: parts[1] }
  return null
}

export const claimedTarget = (pathname: string, today: string): RecordsTarget | null => {
  const named = namedTarget(pathname)
  if (named?.kind === "day") return named.day <= today ? named : null
  if (named?.kind === "week")
    return named.start === mondayOf(named.start) && named.start < mondayOf(today) ? named : null
  return null
}

export const targetFromPath = (
  pathname: string,
  calendar: RecordsCalendar | undefined,
  today: string,
): RecordsTarget | null => {
  const named = calendar ? namedTarget(pathname) : null
  if (named?.kind === "day") return selectableDays(calendar, today).includes(named.day) ? named : null
  if (named?.kind === "week") return selectableWeeks(calendar, today).includes(named.start) ? named : null
  return null
}
