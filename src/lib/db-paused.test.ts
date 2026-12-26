import { describe, expect, it } from "vitest"

import { isPausedError, pausedUntil, pausedUntilOf, refusesUpFront, untilLabel } from "./db-paused"

class NeonDbError extends Error {
  code: string | undefined
  constructor(message: string, code?: string) {
    super(message)
    this.code = code
  }
}

const at = (iso: string) => Date.parse(iso)

describe("isPausedError", () => {
  it("recognises the driver's error for a project over its transfer quota", () => {
    expect(
      isPausedError(
        new NeonDbError("Server error (HTTP status 402): Your project has exceeded the data transfer quota."),
      ),
    ).toBe(true)
  })

  it("recognises a 402 whatever its body says", () => {
    expect(isPausedError(new NeonDbError("Server error (HTTP status 402): "))).toBe(true)
  })

  it("recognises the quota sentences without the status", () => {
    expect(isPausedError(new Error("Your project has exceeded the compute time quota."))).toBe(true)
    expect(isPausedError(new Error("Your project has exceeded the data transfer quota."))).toBe(true)
  })

  it("recognises a compute that ran out of CU-hours", () => {
    expect(isPausedError(new NeonDbError("compute time quota exceeded", "53000"))).toBe(true)
  })

  it("leaves every other failure alone", () => {
    expect(isPausedError(new NeonDbError("Server error (HTTP status 500): internal"))).toBe(false)
    expect(isPausedError(new NeonDbError("Error connecting to database: TypeError: fetch failed"))).toBe(false)
    expect(isPausedError(new NeonDbError("duplicate key", "23505"))).toBe(false)
    expect(isPausedError(new TypeError("fetch failed"))).toBe(false)
    expect(isPausedError(null)).toBe(false)
    expect(isPausedError("Server error (HTTP status 402)")).toBe(false)
  })
})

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
