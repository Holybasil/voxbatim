import { describe, expect, it } from "vitest"

import { dayFromKey, localDayKey } from "./finished-grid"
import {
  type DayAttempt,
  type DayDetail,
  dayLearned,
  daySummaryOf,
  describeDay,
  mergeDays,
  tierOf,
} from "./review-history"

const local = (year: number, month: number, day: number, hour = 12, minute = 0) =>
  new Date(year, month - 1, day, hour, minute)

const attempt = (overrides: Partial<DayAttempt>): DayAttempt => ({
  lemmaKey: "price in",
  senseNo: 1,
  expression: "price in",
  senseZh: null,
  grade: 3,
  intervalBefore: 0,
  intervalAfter: 4.8,
  appliedAt: local(2026, 11, 20, 9).toISOString(),
  ...overrides,
})

const answeredOn = (lemmaKey: string, sessionId: string, appliedAt: string | null = `${sessionId}T09:00:00Z`) => ({
  lemmaKey,
  senseNo: 1,
  sessionId,
  appliedAt,
})

describe("tierOf", () => {
  it("splits at one day and at 21 days", () => {
    expect(tierOf(0.5)).toBe("shaky")
    expect(tierOf(1)).toBe("sticking")
    expect(tierOf(21)).toBe("sticking")
    expect(tierOf(21.5)).toBe("learned")
  })
})

describe("dayFromKey", () => {
  it("reads the key as a local date, not UTC midnight", () => {
    const date = dayFromKey("2026-11-20")
    expect([date.getFullYear(), date.getMonth(), date.getDate(), date.getHours()]).toEqual([2026, 10, 20, 0])
    expect(localDayKey(date)).toBe("2026-11-20")
  })
})

describe("describeDay", () => {
  it("calls an expression new when its first applied answer ever was on this day", () => {
    const detail = describeDay(
      "2026-11-20",
      [attempt({ lemmaKey: "a", expression: "a" }), attempt({ lemmaKey: "b", expression: "b" })],
      [answeredOn("a", "2026-11-20"), answeredOn("b", "2026-11-14"), answeredOn("b", "2026-11-20")],
    )
    expect(detail.fresh.map(item => item.expression)).toEqual(["a"])
    expect(detail.reviewed.map(item => item.expression)).toEqual(["b"])
  })

  it("ignores an earlier answer that was never applied when deciding what is new", () => {
    const detail = describeDay(
      "2026-11-20",
      [attempt({ lemmaKey: "a", expression: "a" })],
      [answeredOn("a", "2026-11-14", null), answeredOn("a", "2026-11-20")],
    )
    expect(detail.fresh.map(item => item.expression)).toEqual(["a"])
  })

  it("lists each expression once, in the order first answered", () => {
    const detail = describeDay(
      "2026-11-20",
      [
        attempt({ lemmaKey: "b", expression: "b", appliedAt: local(2026, 11, 20, 10).toISOString() }),
        attempt({ lemmaKey: "a", expression: "a", appliedAt: local(2026, 11, 20, 9).toISOString() }),
        attempt({ lemmaKey: "a", expression: "a", appliedAt: local(2026, 11, 20, 11).toISOString() }),
      ],
      [],
    )
    expect(detail.fresh.map(item => item.expression)).toEqual(["a", "b"])
  })

  it("judges right first time on each expression's first answer of the day: Hard is right, Again is wrong", () => {
    const detail = describeDay(
      "2026-11-20",
      [
        attempt({ lemmaKey: "a", expression: "a", grade: 2, appliedAt: local(2026, 11, 20, 9).toISOString() }),
        attempt({ lemmaKey: "a", expression: "a", grade: 1, appliedAt: local(2026, 11, 20, 10).toISOString() }),
        attempt({ lemmaKey: "b", expression: "b", grade: 1, appliedAt: local(2026, 11, 20, 9).toISOString() }),
        attempt({ lemmaKey: "b", expression: "b", grade: 4, appliedAt: local(2026, 11, 20, 10).toISOString() }),
      ],
      [],
    )
    expect(detail.fresh).toEqual([
      { lemmaKey: "a", senseNo: 1, expression: "a", senseZh: null, right: true },
      { lemmaKey: "b", senseNo: 1, expression: "b", senseZh: null, right: false },
    ])
  })

  it("names each expression's card, so two senses of one word stay apart", () => {
    const detail = describeDay(
      "2026-11-20",
      [attempt({ lemmaKey: "run", senseNo: 1 }), attempt({ lemmaKey: "run", senseNo: 2, grade: 1 })],
      [],
    )
    expect(detail.fresh.map(({ lemmaKey, senseNo, right }) => ({ lemmaKey, senseNo, right }))).toEqual([
      { lemmaKey: "run", senseNo: 1, right: true },
      { lemmaKey: "run", senseNo: 2, right: false },
    ])
  })

  it("counts an expression as learned once, on the answer that took it past 21 days, split by new and review", () => {
    const detail = describeDay(
      "2026-11-20",
      [
        attempt({ lemmaKey: "a", intervalBefore: 0, intervalAfter: 54 }),
        attempt({ lemmaKey: "b", intervalBefore: 12, intervalAfter: 30 }),
        attempt({ lemmaKey: "b", intervalBefore: 21, intervalAfter: 40 }),
        attempt({ lemmaKey: "c", intervalBefore: 30, intervalAfter: 60 }),
        attempt({ lemmaKey: "d", intervalBefore: 4, intervalAfter: 21 }),
      ],
      ["b", "c", "d"].map(key => answeredOn(key, "2026-11-01")),
    )
    expect(detail.learnedFresh).toBe(1)
    expect(detail.learnedReviewed).toBe(1)
    expect(dayLearned(detail)).toBe(2)
  })

  it("never counts an answer whose intervals were not recorded", () => {
    const detail = describeDay(
      "2026-11-20",
      [
        attempt({ lemmaKey: "a", intervalBefore: -1, intervalAfter: 54 }),
        attempt({ lemmaKey: "b", intervalBefore: 0, intervalAfter: -1 }),
      ],
      [],
    )
    expect(detail.learnedFresh).toBeNull()
    expect(dayLearned(detail)).toBeNull()
    const mixed = describeDay(
      "2026-11-20",
      [
        attempt({ lemmaKey: "a", intervalBefore: -1, intervalAfter: -1 }),
        attempt({ lemmaKey: "b", intervalBefore: 0, intervalAfter: 54 }),
      ],
      [],
    )
    expect(dayLearned(mixed)).toBe(1)
  })
})

describe("daySummaryOf", () => {
  const body = { overview_zh: "还行", weak: [] }

  it("shows a written summary, even while it is being rewritten", () => {
    expect(daySummaryOf({ status: "done", body, stale: false })).toEqual({
      state: "done",
      summary: body,
      writing: false,
    })
    expect(daySummaryOf({ status: "pending", body, stale: false })).toEqual({
      state: "done",
      summary: body,
      writing: true,
    })
  })

  it("waits on a fresh claim and gives up on a stale one", () => {
    expect(daySummaryOf({ status: "pending", body: null, stale: false })).toEqual({ state: "writing" })
    expect(daySummaryOf({ status: "pending", body: null, stale: true })).toEqual({ state: "none" })
    expect(daySummaryOf({ status: "failed", body: null, stale: false })).toEqual({ state: "none" })
    expect(daySummaryOf(null)).toEqual({ state: "none" })
  })
})

describe("mergeDays", () => {
  const item = (lemmaKey: string, right: boolean) => ({
    lemmaKey,
    senseNo: 1,
    expression: lemmaKey,
    senseZh: null,
    right,
  })
  const detail = (sessionId: string, parts: Partial<DayDetail>): DayDetail => ({
    sessionId,
    fresh: [],
    reviewed: [],
    learnedFresh: 0,
    learnedReviewed: 0,
    ...parts,
  })

  it("keeps each expression once, judged by its first answer of the week", () => {
    const week = mergeDays("2026-11-16", [
      detail("2026-11-16", { reviewed: [item("a", false), item("b", true)], learnedReviewed: 1 }),
      detail("2026-11-17", { reviewed: [item("a", true)], fresh: [item("c", true)], learnedFresh: 1 }),
      detail("2026-11-18", { reviewed: [item("c", false), item("b", false)] }),
    ])
    expect(week.sessionId).toBe("2026-11-16")
    expect(week.reviewed).toEqual([item("a", false), item("b", true)])
    expect(week.fresh).toEqual([item("c", true)])
    expect(dayLearned(week)).toBe(2)
  })

  it("tells the same expression apart by its sense", () => {
    const other = { ...item("a", true), senseNo: 2 }
    const week = mergeDays("2026-11-16", [
      detail("2026-11-16", { reviewed: [item("a", false)] }),
      detail("2026-11-17", { reviewed: [other] }),
    ])
    expect(week.reviewed).toEqual([item("a", false), other])
  })

  it("knows no learned count when no day does, and nothing from no days", () => {
    expect(
      dayLearned(mergeDays("2026-11-16", [detail("2026-11-16", { learnedFresh: null, learnedReviewed: null })])),
    ).toBeNull()
    expect(mergeDays("2026-11-16", [])).toEqual(detail("2026-11-16", { learnedFresh: null, learnedReviewed: null }))
  })
})
