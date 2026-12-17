import { describe, expect, it } from "vitest"

import { NO_DISMISSED, dismissedOn, parseDismissed, withDismissed } from "./bubble-dismissals"

describe("bubble dismissals", () => {
  const today = "2026-12-14"

  it("keeps today's dismissed ids", () => {
    const stored = parseDismissed(JSON.stringify({ day: today, ids: ["d", "review:2026-12-14"] }))
    expect([...dismissedOn(stored, today)]).toEqual(["d", "review:2026-12-14"])
  })

  it("forgets ids dismissed on another day", () => {
    const stored = parseDismissed(JSON.stringify({ day: "2026-12-13", ids: ["d"] }))
    expect(dismissedOn(stored, today).size).toBe(0)
  })

  it("reads missing or malformed storage as nothing dismissed", () => {
    expect(parseDismissed(null)).toEqual(NO_DISMISSED)
    expect(parseDismissed("{")).toEqual(NO_DISMISSED)
    expect(parseDismissed(JSON.stringify({ day: 3, ids: ["d"] }))).toEqual(NO_DISMISSED)
    expect(parseDismissed(JSON.stringify({ day: today, ids: "d" }))).toEqual(NO_DISMISSED)
    expect(parseDismissed(JSON.stringify({ day: today, ids: ["d", 4] }))).toEqual({ day: today, ids: ["d"] })
  })

  it("adds to today's list and starts over on a new day", () => {
    const first = withDismissed(NO_DISMISSED, "d", today)
    expect(first).toEqual({ day: today, ids: ["d"] })
    expect(withDismissed(first, "goal", today)).toEqual({ day: today, ids: ["d", "goal"] })
    expect(withDismissed(first, "d", today)).toEqual(first)
    expect(withDismissed(first, "goal", "2026-12-15")).toEqual({ day: "2026-12-15", ids: ["goal"] })
  })
})
