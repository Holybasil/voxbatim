import { readFileSync } from "node:fs"

import { isRecord } from "../../shared/guards.ts"

const queries = JSON.parse(readFileSync(new URL("../../shared/latest-notes.json", import.meta.url), "utf8"))

export const LATEST_DAY = queries.latestDay
export const LATEST_WEEK = queries.latestWeek

const isDayKey = value => typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value)

const parseWeek = body => {
  if (!isRecord(body) || !isRecord(body.week)) return null
  const { start, end } = body.week
  return isDayKey(start) && isDayKey(end) ? { start, end } : null
}

export const latestNotes = (dayRow, weekRow) => {
  const week = weekRow ? parseWeek(weekRow.body) : null
  return {
    latestDay:
      dayRow && isRecord(dayRow.body)
        ? {
            id: String(dayRow.id),
            day: String(dayRow.period),
            seen: dayRow.seen_at !== null,
            empty: dayRow.body.empty === true,
          }
        : null,
    latestWeek:
      weekRow && week
        ? { id: String(weekRow.id), seen: weekRow.seen_at !== null, start: week.start, end: week.end }
        : null,
  }
}
