import { describe, expect, it } from "vitest"

import { localDayKey, msUntilNextDay } from "./finished-grid"

/** A local wall-clock instant, so a test says the same thing in every timezone the suite runs in. */
const local = (year: number, month: number, day: number, hour = 12) => new Date(year, month - 1, day, hour)

describe("localDayKey", () => {
  it("reads the calendar day off local getters, not off UTC", () => {
    expect(localDayKey(local(2026, 9, 10))).toBe("2026-09-10")
  })

  it("keeps a just-after-midnight instant on its own local day", () => {
    const justAfterMidnight = local(2026, 9, 10, 0)
    justAfterMidnight.setMinutes(30)
    expect(localDayKey(justAfterMidnight)).toBe("2026-09-10")
  })

  it("pads single-digit months and days", () => {
    expect(localDayKey(local(2026, 1, 5))).toBe("2026-01-05")
  })
})

describe("msUntilNextDay", () => {
  it("counts to the next local midnight", () => {
    expect(msUntilNextDay(new Date(2026, 11, 14, 23, 59, 50))).toBe(10_000)
  })

  it("is a whole day at midnight itself", () => {
    expect(msUntilNextDay(new Date(2026, 11, 14, 0, 0, 0))).toBe(24 * 60 * 60 * 1000)
  })
})
