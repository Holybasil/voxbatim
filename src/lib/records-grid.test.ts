import { describe, expect, it } from "vitest"

import type { CalendarDay, RecordsCalendar } from "./records"
import {
  addMonths,
  answerUnseen,
  buildRecordsGrid,
  defaultTarget,
  formatWeekRange,
  hasNoRecords,
  isLatestWeek,
  monthIndex,
  monthOf,
  monthWeeks,
  moveInGrid,
  savedOn,
  savedTarget,
  selectableDays,
  selectableWeeks,
  stepTargets,
  summaryPending,
  targetMonth,
  weekBarHeights,
} from "./records-grid"

const day = (overrides: Partial<CalendarDay> = {}): CalendarDay => ({
  episodes: [],
  listenedSeconds: 0,
  reviewed: 0,
  learned: 0,
  saved: 0,
  explained: 0,
  asked: 0,
  practised: 0,
  shadowed: 0,
  ...overrides,
})

const TODAY = "2026-11-24"

const calendar = (overrides: Partial<RecordsCalendar> = {}): RecordsCalendar => ({
  today: TODAY,
  days: {
    "2026-11-10": day({ reviewed: 4 }),
    "2026-11-17": day({ listenedSeconds: 600 }),
    "2026-11-20": day({ saved: 2 }),
    "2026-11-23": day({ reviewed: 25, listenedSeconds: 1200 }),
    "2026-11-24": day({ reviewed: 3 }),
  },
  weeks: {
    "2026-11-09": { listenedSeconds: 0, reviewed: 4, learned: 0 },
    "2026-11-16": { listenedSeconds: 600, reviewed: 0, learned: 1 },
    "2026-11-23": { listenedSeconds: 1200, reviewed: 28, learned: 2 },
  },
  latestDay: null,
  latestWeek: null,
  ...overrides,
})

describe("weekBarHeights", () => {
  it("scales each bar against the largest visible week of its own kind", () => {
    const heights = weekBarHeights([
      { listenedSeconds: 600, reviewed: 10, learned: 0 },
      null,
      { listenedSeconds: 1200, reviewed: 5, learned: 4 },
    ])
    expect(heights[0]).toEqual({ listened: 0.5, reviewed: 1, learned: 0 })
    expect(heights[1]).toBeNull()
    expect(heights[2]).toEqual({ listened: 1, reviewed: 0.5, learned: 1 })
  })

  it("leaves every bar empty when nothing was done", () => {
    expect(weekBarHeights([{ listenedSeconds: 0, reviewed: 0, learned: 0 }])).toEqual([
      { listened: 0, reviewed: 0, learned: 0 },
    ])
  })
})

describe("what can be selected", () => {
  it("offers today, even empty, and never the future", () => {
    expect(selectableDays(calendar(), TODAY)).toEqual(["2026-11-10", "2026-11-17", "2026-11-20", "2026-11-23", TODAY])
    expect(selectableDays(calendar({ days: {}, weeks: {} }), TODAY)).toEqual([TODAY])
  })

  it("never offers an empty past day", () => {
    const quiet = calendar({ days: { ...calendar().days, "2026-11-21": day() } })
    expect(selectableDays(quiet, TODAY)).not.toContain("2026-11-21")
    const cell = buildRecordsGrid(quiet, TODAY, 1)
      .flatMap(week => week.days)
      .find(cell => cell.key === "2026-11-21")!
    expect(cell.data).not.toBeNull()
    expect(cell.selectable).toBe(false)
  })

  it("offers a day that only had shadowing, and its week", () => {
    const shadowed = calendar({ days: { ...calendar().days, "2026-11-04": day({ shadowed: 3 }) } })
    expect(selectableDays(shadowed, TODAY)).toContain("2026-11-04")
    expect(selectableWeeks(shadowed, TODAY)).toContain("2026-11-02")
  })

  it("offers an empty day that has a daily record", () => {
    const keys = selectableDays(
      calendar({ latestDay: { id: "n1", seen: false, day: "2026-11-22", empty: true } }),
      TODAY,
    )
    expect(keys).toContain("2026-11-22")
  })

  it("never offers the current week", () => {
    expect(selectableWeeks(calendar(), TODAY)).toEqual(["2026-11-09", "2026-11-16"])
  })

  it("calls only the last selectable week the latest", () => {
    expect(isLatestWeek(calendar(), TODAY, "2026-11-16")).toBe(true)
    expect(isLatestWeek(calendar(), TODAY, "2026-11-09")).toBe(false)
    expect(isLatestWeek(calendar(), TODAY, "2026-11-23")).toBe(false)
    expect(isLatestWeek(undefined, TODAY, "2026-11-16")).toBe(false)
  })

  it("marks today selectable and the current week not", () => {
    const grid = buildRecordsGrid(calendar(), TODAY, 4)
    const current = grid.at(-1)!
    expect(current.isCurrent).toBe(true)
    expect(current.selectable).toBe(false)
    const today = current.days.find(cell => cell.key === TODAY)!
    expect(today.isToday).toBe(true)
    expect(today.selectable).toBe(true)
    expect(today.data?.reviewed).toBe(3)
    expect(current.days.find(cell => cell.key === "2026-11-23")!.selectable).toBe(true)
    expect(current.days.find(cell => cell.key === "2026-11-25")!.isFuture).toBe(true)
  })
})

describe("buildRecordsGrid", () => {
  it("fills the width, ends on this week and starts on a Monday", () => {
    const grid = buildRecordsGrid(calendar(), TODAY, 6)
    expect(grid).toHaveLength(6)
    expect(grid[0].key).toBe("2026-10-19")
    expect(grid.at(-1)!.key).toBe("2026-11-23")
    expect(grid.every(week => week.days.length === 7)).toBe(true)
  })

  it("grows left to reach the earliest record", () => {
    const grid = buildRecordsGrid(calendar({ days: { "2026-09-01": day({ reviewed: 1 }) }, weeks: {} }), TODAY, 2)
    expect(grid[0].key).toBe("2026-08-31")
  })

  it("labels a month only where it changes", () => {
    const grid = buildRecordsGrid(calendar(), TODAY, 6)
    expect(grid.map(week => week.monthLabel)).toEqual(["Oct", null, "Nov", null, null, null])
  })
})

describe("targetMonth", () => {
  it("opens a day on its month and a week on the month holding its Sunday", () => {
    expect(targetMonth({ kind: "day", day: "2026-11-30" })).toEqual({ year: 2026, month: 10 })
    expect(targetMonth({ kind: "week", start: "2026-11-30" })).toEqual({ year: 2026, month: 11 })
    expect(targetMonth({ kind: "week", start: "2026-11-16" })).toEqual({ year: 2026, month: 10 })
  })
})

describe("monthWeeks", () => {
  const grid = buildRecordsGrid(calendar(), TODAY, 1)
  const november = monthWeeks(grid, { year: 2026, month: 10 }, TODAY)

  it("lays a month out in Monday-first rows, through its last day", () => {
    expect(november.map(week => week.key)).toEqual([
      "2026-10-26",
      "2026-11-02",
      "2026-11-09",
      "2026-11-16",
      "2026-11-23",
      "2026-11-30",
    ])
  })

  it("keeps the other month's days in a row but never offers them", () => {
    const first = november[0].days
    expect(first.slice(0, 6).every(cell => cell.outside && !cell.selectable)).toBe(true)
    expect(first[6]).toMatchObject({ key: "2026-11-01", outside: false })
  })

  it("gives a week spanning two months its week cell only in the month holding its Sunday", () => {
    const december = monthWeeks(grid, { year: 2026, month: 11 }, TODAY)
    expect(november.find(row => row.key === "2026-11-30")).toMatchObject({ elsewhere: true, selectable: false })
    expect(december.find(row => row.key === "2026-11-30")!.elsewhere).toBe(false)
    expect(november.find(row => row.key === "2026-10-26")!.elsewhere).toBe(false)
  })

  it("carries what the calendar knows and fills in what it does not", () => {
    const week = november.find(row => row.key === "2026-11-09")!
    expect(week.selectable).toBe(true)
    expect(week.days[1]).toMatchObject({ key: "2026-11-10", selectable: true })
    expect(week.days[1].data?.reviewed).toBe(4)
    const earlier = november.find(row => row.key === "2026-11-02")!
    expect(earlier.selectable).toBe(false)
    expect(earlier.days.every(cell => !cell.selectable && cell.data === null)).toBe(true)
  })

  it("marks this week and the future", () => {
    expect(november.find(row => row.key === "2026-11-23")!.isCurrent).toBe(true)
    const last = november.at(-1)!
    expect(last.selectable).toBe(false)
    expect(last.days[0]).toMatchObject({ key: "2026-11-30", isFuture: true, selectable: false, outside: false })
  })
})

describe("months", () => {
  it("reads the month of a day and steps across years", () => {
    expect(monthOf("2026-11-24")).toEqual({ year: 2026, month: 10 })
    expect(addMonths({ year: 2026, month: 0 }, -1)).toEqual({ year: 2025, month: 11 })
    expect(addMonths({ year: 2026, month: 11 }, 1)).toEqual({ year: 2027, month: 0 })
    expect(monthIndex({ year: 2026, month: 1 }) - monthIndex({ year: 2025, month: 11 })).toBe(2)
  })
})

describe("stepTargets", () => {
  it("steps from yesterday to today and stops there", () => {
    const steps = stepTargets(calendar(), TODAY, { kind: "day", day: "2026-11-23" })
    expect(steps.next).toEqual({ kind: "day", day: TODAY })
    expect(steps.previous).toEqual({ kind: "day", day: "2026-11-20" })
    expect(stepTargets(calendar(), TODAY, { kind: "day", day: TODAY }).next).toBeNull()
  })

  it("stops at the first record", () => {
    expect(stepTargets(calendar(), TODAY, { kind: "day", day: "2026-11-10" }).previous).toBeNull()
  })

  it("stops weeks at the last complete one", () => {
    const steps = stepTargets(calendar(), TODAY, { kind: "week", start: "2026-11-16" })
    expect(steps.next).toBeNull()
    expect(steps.previous).toEqual({ kind: "week", start: "2026-11-09" })
  })
})

describe("answerUnseen", () => {
  it("reads the bubble's daily record by its period, then the weekly summary", () => {
    const day = { period: "2026-11-23", seen: false, empty: false }
    const week = { start: "2026-11-16", seen: false }
    expect(answerUnseen({ day, week }, TODAY)).toEqual({ kind: "day", day: "2026-11-23" })
    expect(answerUnseen({ day: { ...day, seen: true }, week }, TODAY)).toEqual({ kind: "week", start: "2026-11-16" })
  })

  it("skips an unseen quiet day, which has no summary to read", () => {
    const quiet = { period: "2026-11-23", seen: false, empty: true }
    expect(answerUnseen({ day: quiet, week: null }, TODAY)).toBeNull()
    expect(answerUnseen({ day: quiet, week: null }, TODAY, true)).toEqual({ kind: "day", day: "2026-11-23" })
    expect(answerUnseen({ day: quiet, week: { start: "2026-11-16", seen: false } }, TODAY)).toEqual({
      kind: "week",
      start: "2026-11-16",
    })
  })

  it("skips a record for today or for this week", () => {
    expect(answerUnseen({ day: { period: TODAY, seen: false, empty: false }, week: null }, TODAY)).toBeNull()
    expect(answerUnseen({ day: null, week: { start: "2026-11-23", seen: false } }, TODAY)).toBeNull()
  })
})

describe("defaultTarget", () => {
  it("opens an unseen daily record first", () => {
    const target = defaultTarget(
      calendar({
        latestDay: { id: "d", seen: false, day: "2026-11-23", empty: false },
        latestWeek: { id: "w", seen: false, start: "2026-11-16", end: "2026-11-22" },
      }),
      TODAY,
    )
    expect(target).toEqual({ kind: "day", day: "2026-11-23" })
  })

  it("opens an unseen week once the day is seen", () => {
    const target = defaultTarget(
      calendar({
        latestDay: { id: "d", seen: true, day: "2026-11-23", empty: false },
        latestWeek: { id: "w", seen: false, start: "2026-11-16", end: "2026-11-22" },
      }),
      TODAY,
    )
    expect(target).toEqual({ kind: "week", start: "2026-11-16" })
  })

  it("otherwise opens today", () => {
    expect(defaultTarget(calendar(), TODAY, new Date(2026, 10, 24, 12, 0))).toEqual({ kind: "day", day: TODAY })
  })

  it("opens nothing while there is no past day or week to go back to", () => {
    expect(defaultTarget(calendar({ days: { [TODAY]: day({ listenedSeconds: 120 }) }, weeks: {} }), TODAY)).toBeNull()
  })

  const EARLY = new Date(2026, 10, 24, 0, 30)
  const LATE = new Date(2026, 10, 24, 5, 0)

  it("opens yesterday before 05:00 while its daily record is still being written", () => {
    const pending = calendar({ latestDay: { id: "d", seen: true, day: "2026-11-22", empty: false } })
    expect(defaultTarget(pending, TODAY, EARLY)).toEqual({ kind: "day", day: "2026-11-23" })
  })

  it("opens today from 05:00 even when yesterday's record never came", () => {
    const pending = calendar({ latestDay: { id: "d", seen: true, day: "2026-11-22", empty: false } })
    expect(defaultTarget(pending, TODAY, LATE)).toEqual({ kind: "day", day: TODAY })
  })

  it("opens today once yesterday's record is written and seen, or yesterday had no activity", () => {
    const written = calendar({ latestDay: { id: "d", seen: true, day: "2026-11-23", empty: false } })
    expect(defaultTarget(written, TODAY, EARLY)).toEqual({ kind: "day", day: TODAY })
    const quiet = calendar({ days: { "2026-11-20": day({ saved: 2 }) }, latestDay: null })
    expect(defaultTarget(quiet, TODAY, EARLY)).toEqual({ kind: "day", day: TODAY })
  })

  it("has nothing to open without records", () => {
    expect(defaultTarget(calendar({ days: {}, weeks: {} }), TODAY)).toBeNull()
    expect(defaultTarget(undefined, TODAY)).toBeNull()
  })
})

describe("hasNoRecords", () => {
  it("is true only when no day, week or record has anything", () => {
    expect(hasNoRecords(calendar({ days: {}, weeks: {} }))).toBe(true)
    expect(hasNoRecords(calendar({ days: { "2026-11-20": day() }, weeks: {} }))).toBe(true)
    expect(hasNoRecords(calendar())).toBe(false)
  })

  it("counts today's activity", () => {
    expect(hasNoRecords(calendar({ days: { [TODAY]: day({ listenedSeconds: 120 }) }, weeks: {} }))).toBe(false)
  })

  it("counts an empty latest daily record", () => {
    const latestDay = { id: "n1", seen: true, day: "2026-11-22", empty: true }
    expect(hasNoRecords(calendar({ days: {}, weeks: {}, latestDay }))).toBe(false)
  })
})

describe("summaryPending", () => {
  const yesterday = { day: "2026-11-23", empty: false, note: null }

  it("is true for yesterday with activity and no daily record", () => {
    expect(summaryPending(yesterday, TODAY)).toBe(true)
  })

  it("is false on an empty day, a day with a record, or an older day", () => {
    const note = { id: "n", seen: true, comment: null, lead: null, sections: null, next: null, list: null }
    expect(summaryPending({ ...yesterday, empty: true }, TODAY)).toBe(false)
    expect(summaryPending({ ...yesterday, note }, TODAY)).toBe(false)
    expect(summaryPending({ ...yesterday, day: "2026-11-22" }, TODAY)).toBe(false)
  })

  it("crosses a month boundary", () => {
    expect(summaryPending({ ...yesterday, day: "2026-11-30" }, "2026-12-01")).toBe(true)
  })
})

describe("formatWeekRange", () => {
  it("names the month once inside a month and twice across one", () => {
    expect(formatWeekRange("2026-11-16")).toBe("Nov 16 – 22")
    expect(formatWeekRange("2026-11-30")).toBe("Nov 30 – Dec 6")
  })
})

describe("moveInGrid", () => {
  const grid = buildRecordsGrid(calendar(), TODAY, 4)
  const at = (kind: "day" | "week", key: string) => ({ kind, key })

  it("moves left and right along a weekday row", () => {
    expect(moveInGrid(grid, at("day", "2026-11-10"), "ArrowRight")).toEqual(at("day", "2026-11-17"))
    expect(moveInGrid(grid, at("day", "2026-11-17"), "ArrowLeft")).toEqual(at("day", "2026-11-10"))
  })

  it("skips weeks whose cell in that row cannot be selected", () => {
    const sparse = buildRecordsGrid(
      calendar({ days: { "2026-11-03": day({ reviewed: 1 }), "2026-11-17": day({ reviewed: 1 }) }, weeks: {} }),
      TODAY,
      4,
    )
    expect(moveInGrid(sparse, at("day", "2026-11-03"), "ArrowRight")).toEqual(at("day", "2026-11-17"))
  })

  it("stays when the row has nothing further that way", () => {
    expect(moveInGrid(grid, at("day", TODAY), "ArrowRight")).toBeNull()
    expect(moveInGrid(grid, at("day", "2026-11-20"), "ArrowLeft")).toBeNull()
    expect(moveInGrid(grid, at("day", "2026-11-17"), "ArrowUp")).toBeNull()
  })

  it("moves up and down a column between selectable days", () => {
    expect(moveInGrid(grid, at("day", "2026-11-17"), "ArrowDown")).toEqual(at("day", "2026-11-20"))
    expect(moveInGrid(grid, at("day", "2026-11-20"), "ArrowUp")).toEqual(at("day", "2026-11-17"))
  })

  it("goes down from a column's last selectable day to its week cell and back up", () => {
    expect(moveInGrid(grid, at("day", "2026-11-20"), "ArrowDown")).toEqual(at("week", "2026-11-16"))
    expect(moveInGrid(grid, at("week", "2026-11-16"), "ArrowUp")).toEqual(at("day", "2026-11-20"))
    expect(moveInGrid(grid, at("week", "2026-11-16"), "ArrowDown")).toBeNull()
  })

  it("goes down to today but not into the current week's cell", () => {
    expect(moveInGrid(grid, at("day", "2026-11-23"), "ArrowDown")).toEqual(at("day", TODAY))
    expect(moveInGrid(grid, at("day", TODAY), "ArrowDown")).toBeNull()
  })

  it("reaches today along its row", () => {
    expect(moveInGrid(grid, at("day", "2026-11-17"), "ArrowRight")).toEqual(at("day", TODAY))
  })

  it("moves left and right between selectable weeks", () => {
    expect(moveInGrid(grid, at("week", "2026-11-16"), "ArrowLeft")).toEqual(at("week", "2026-11-09"))
    expect(moveInGrid(grid, at("week", "2026-11-16"), "ArrowRight")).toBeNull()
  })

  it("jumps to the first and last selectable cell of the row", () => {
    expect(moveInGrid(grid, at("day", "2026-11-17"), "Home")).toEqual(at("day", "2026-11-10"))
    expect(moveInGrid(grid, at("day", "2026-11-10"), "End")).toEqual(at("day", TODAY))
    expect(moveInGrid(grid, at("week", "2026-11-16"), "Home")).toEqual(at("week", "2026-11-09"))
  })
})

describe("savedOn", () => {
  const at = (day: number, hour: number) => new Date(2026, 10, day, hour, 30).toISOString()

  it("takes the day the reader's own clock said, edges included", () => {
    const day = { kind: "day", day: "2026-11-20" } as const
    expect(savedOn(at(20, 0), day)).toBe(true)
    expect(savedOn(at(20, 23), day)).toBe(true)
    expect(savedOn(at(21, 0), day)).toBe(false)
    expect(savedOn(at(19, 23), day)).toBe(false)
  })

  it("takes Monday to Sunday for a week", () => {
    const week = { kind: "week", start: "2026-11-16" } as const
    expect(savedOn(at(16, 0), week)).toBe(true)
    expect(savedOn(at(22, 23), week)).toBe(true)
    expect(savedOn(at(23, 0), week)).toBe(false)
    expect(savedOn(at(15, 23), week)).toBe(false)
  })

  it("keeps nothing it cannot date", () => {
    expect(savedOn("not a date", { kind: "day", day: "2026-11-20" })).toBe(false)
  })
})

describe("savedTarget", () => {
  it("is this week's newest day with something saved", () => {
    const shown = calendar({
      days: { "2026-11-10": day({ saved: 2 }), "2026-11-23": day({ saved: 3 }), [TODAY]: day({ saved: 1 }) },
    })
    expect(savedTarget(shown, TODAY)).toEqual({ kind: "day", day: TODAY })
    expect(selectableDays(shown, TODAY)).toContain(TODAY)
    const monday = calendar({ days: { "2026-11-10": day({ saved: 2 }), "2026-11-23": day({ saved: 3 }) } })
    expect(savedTarget(monday, TODAY)).toEqual({ kind: "day", day: "2026-11-23" })
  })

  it("is the newest earlier week with something saved when this week has nothing saved", () => {
    const shown = calendar({
      days: {
        "2026-11-03": day({ saved: 2 }),
        "2026-11-10": day({ saved: 1 }),
        "2026-11-18": day({ listenedSeconds: 600, reviewed: 4 }),
        [TODAY]: day({ reviewed: 3 }),
      },
    })
    expect(savedTarget(shown, TODAY)).toEqual({ kind: "week", start: "2026-11-09" })
    expect(selectableWeeks(shown, TODAY)).toContain("2026-11-09")
  })

  it("is none when nothing was saved, or the calendar is not loaded", () => {
    expect(savedTarget(calendar({ days: { [TODAY]: day({ reviewed: 3 }) } }), TODAY)).toBeNull()
    expect(savedTarget(undefined, TODAY)).toBeNull()
  })
})
