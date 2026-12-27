import { describe, expect, it } from "vitest"

import { pausedUntil, pausedUntilOf, refusesUpFront, untilLabel } from "./db-paused"

const at = (iso: string) => Date.parse(iso)

describe("pausedUntil", () => {
  it("is the first of next month, in UTC", () => {
    expect(pausedUntil(at("2026-12-23T10:00:00Z"))).toBe("2027-01-01")
    expect(pausedUntil(at("2026-12-31T23:59:00Z"))).toBe("2027-01-01")
    expect(pausedUntil(at("2027-01-02T00:00:00Z"))).toBe("2027-02-01")
  })

  it("is today when paused on the first, the reset not yet through", () => {
    expect(pausedUntil(at("2027-01-01T00:00:00Z"))).toBe("2027-01-01")
    expect(pausedUntil(at("2027-01-01T23:59:59Z"))).toBe("2027-01-01")
  })
})

describe("pausedUntilOf", () => {
  it("reads the date from a paused answer", () => {
    expect(pausedUntilOf({ error: "paused", until: "2027-01-01" })).toBe("2027-01-01")
  })

  it("is null for any other answer", () => {
    expect(pausedUntilOf({ error: "storage unavailable" })).toBeNull()
    expect(pausedUntilOf({ error: "paused" })).toBeNull()
    expect(pausedUntilOf({ error: "paused", until: "soon" })).toBeNull()
    expect(pausedUntilOf(null)).toBeNull()
  })
})

describe("refusesUpFront", () => {
  it("refuses while the reset is still ahead", () => {
    expect(refusesUpFront("2027-01-01", at("2026-12-31T23:59:59Z"))).toBe(true)
  })

  it("sends once the reset has come, so the answer decides", () => {
    expect(refusesUpFront("2027-01-01", at("2027-01-01T00:00:00Z"))).toBe(false)
    expect(refusesUpFront("2026-12-22", at("2026-12-23T10:00:00Z"))).toBe(false)
  })

  it("sends when nothing is known to be paused", () => {
    expect(refusesUpFront(null, at("2026-12-23T10:00:00Z"))).toBe(false)
  })
})

describe("untilLabel", () => {
  it("names the reset's day in the reader's time zone", () => {
    expect(untilLabel("2027-01-01", "Etc/GMT-8")).toBe("Jan 1")
    expect(untilLabel("2027-01-01", "UTC")).toBe("Jan 1")
    expect(untilLabel("2027-01-01", "Etc/GMT+5")).toBe("Dec 31")
  })
})
