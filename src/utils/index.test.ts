import { describe, expect, it } from "vitest"

import { formatClock } from "."

describe("formatClock", () => {
  it("writes minutes and seconds with two digits under an hour", () => {
    expect(formatClock(0)).toBe("00:00")
    expect(formatClock(576.46)).toBe("09:36")
  })

  it("adds the hour once past one", () => {
    expect(formatClock(3735)).toBe("1:02:15")
  })
})
