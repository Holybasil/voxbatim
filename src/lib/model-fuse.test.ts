import { describe, expect, it } from "vitest"

import { utcDay } from "./model-fuse"

describe("utcDay", () => {
  it("changes day at UTC midnight, which is 08:00 at UTC+8", () => {
    expect(utcDay(Date.parse("2026-11-23T23:59:59.999Z"))).toBe("2026-11-23")
    expect(utcDay(Date.parse("2026-11-24T00:00:00.000Z"))).toBe("2026-11-24")
    expect(utcDay(Date.parse("2026-11-24T07:59:59+08:00"))).toBe("2026-11-23")
    expect(utcDay(Date.parse("2026-11-24T08:00:00+08:00"))).toBe("2026-11-24")
  })
})
