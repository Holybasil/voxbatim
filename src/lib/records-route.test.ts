import { describe, expect, it } from "vitest"

import type { CalendarDay, RecordsCalendar } from "./records"
import { claimedTarget, isRecordsPath, recordsPath, tabFromPath, targetFromPath } from "./records-route"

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

const CALENDAR: RecordsCalendar = {
  today: TODAY,
  days: {
    "2026-11-10": day({ reviewed: 4 }),
    "2026-11-17": day({ listenedSeconds: 600 }),
    "2026-11-20": day({ saved: 2 }),
    "2026-11-23": day({ reviewed: 25 }),
  },
  weeks: {
    "2026-11-09": { listenedSeconds: 0, reviewed: 4, learned: 0 },
    "2026-11-16": { listenedSeconds: 600, reviewed: 0, learned: 1 },
    "2026-11-23": { listenedSeconds: 0, reviewed: 25, learned: 0 },
  },
  latestDay: null,
  latestWeek: null,
}

const at = (pathname: string) => targetFromPath(pathname, CALENDAR, TODAY)

describe("recordsPath", () => {
  it("names a day and a week, with the tab last", () => {
    expect(recordsPath({ kind: "day", day: "2026-11-20" }, "saved")).toBe("/records/2026-11-20/saved")
    expect(recordsPath({ kind: "week", start: "2026-11-16" }, "summary")).toBe("/records/week/2026-11-16/summary")
  })
})

describe("tabFromPath", () => {
  it("reads the last segment when it names a tab", () => {
    expect(tabFromPath("/records/week/2026-11-16/reviewed/")).toBe("reviewed")
    expect(tabFromPath("/records/2099-01-01/saved")).toBe("saved")
  })

  it("has no tab without one, or with a word that is not a tab", () => {
    expect(tabFromPath("/records")).toBeNull()
    expect(tabFromPath("/records/2026-11-20")).toBeNull()
    expect(tabFromPath("/records/2026-11-20/explained")).toBeNull()
    expect(tabFromPath("/records/saved")).toBe("saved")
    expect(tabFromPath("/collection")).toBeNull()
  })
})

describe("isRecordsPath", () => {
  it("is Records and everything under it, and nothing that only starts like it", () => {
    expect(isRecordsPath("/records")).toBe(true)
    expect(isRecordsPath("/records/")).toBe(true)
    expect(isRecordsPath("/records/2026-11-20")).toBe(true)
    expect(isRecordsPath("/records/week/2026-11-16")).toBe(true)
    expect(isRecordsPath("/recordsx")).toBe(false)
    expect(isRecordsPath("/")).toBe(false)
  })
})

describe("targetFromPath", () => {
  it("opens a day or a week the calendar offers", () => {
    expect(at("/records/2026-11-20")).toEqual({ kind: "day", day: "2026-11-20" })
    expect(at("/records/2026-11-20/")).toEqual({ kind: "day", day: "2026-11-20" })
    expect(at("/records/week/2026-11-16")).toEqual({ kind: "week", start: "2026-11-16" })
    expect(at(`/records/${TODAY}`)).toEqual({ kind: "day", day: TODAY })
  })

  it("reads past a tab after the day or the week", () => {
    expect(at("/records/2026-11-20/saved")).toEqual({ kind: "day", day: "2026-11-20" })
    expect(at("/records/week/2026-11-16/reviewed/")).toEqual({ kind: "week", start: "2026-11-16" })
    expect(at("/records/saved")).toBeNull()
    expect(at("/records/2026-11-20/explained")).toBeNull()
  })

  it("leaves the plain address to the default", () => {
    expect(at("/records")).toBeNull()
    expect(at("/records/")).toBeNull()
  })

  it("turns away the future, nonsense and impossible dates", () => {
    expect(at("/records/2099-01-01")).toBeNull()
    expect(at("/records/2026-11-25")).toBeNull()
    expect(at("/records/abc")).toBeNull()
    expect(at("/records/2026-02-31")).toBeNull()
    expect(at("/records/week")).toBeNull()
    expect(at("/records/week/abc")).toBeNull()
    expect(at("/records/2026-11-20/extra")).toBeNull()
  })

  it("turns away a week that is not a Monday, this week, and a future week", () => {
    expect(at("/records/week/2026-11-18")).toBeNull()
    expect(at("/records/week/2026-11-23")).toBeNull()
    expect(at("/records/week/2026-11-30")).toBeNull()
  })

  it("turns away days and weeks the calendar would not let you pick", () => {
    expect(at("/records/2026-11-19")).toBeNull()
    expect(at("/records/2026-10-01")).toBeNull()
    expect(at("/records/week/2026-11-02")).toBeNull()
  })

  it("knows nothing before the calendar arrives", () => {
    expect(targetFromPath("/records/2026-11-20", undefined, TODAY)).toBeNull()
  })
})

describe("claimedTarget", () => {
  it("reads the day or week the address names before the calendar is known", () => {
    expect(claimedTarget("/records/2026-11-20/summary", TODAY)).toEqual({ kind: "day", day: "2026-11-20" })
    expect(claimedTarget("/records/2026-11-24/saved", TODAY)).toEqual({ kind: "day", day: TODAY })
    expect(claimedTarget("/records/week/2026-11-16/summary", TODAY)).toEqual({ kind: "week", start: "2026-11-16" })
  })

  it("claims nothing the calendar would surely refuse", () => {
    expect(claimedTarget("/records", TODAY)).toBeNull()
    expect(claimedTarget("/records/2026-11-25/summary", TODAY)).toBeNull()
    expect(claimedTarget("/records/2026-02-30/summary", TODAY)).toBeNull()
    expect(claimedTarget("/records/week/2026-11-17/summary", TODAY)).toBeNull()
    expect(claimedTarget("/records/week/2026-11-23/summary", TODAY)).toBeNull()
    expect(claimedTarget("/notes", TODAY)).toBeNull()
  })
})
