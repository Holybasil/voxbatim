import { describe, expect, it } from "vitest"

import {
  type EpisodeCompletion,
  completionFor,
  crossedSpokenEnd,
  isEpisodeCompletion,
  newestFinishedFirst,
  stoppedPastSpokenEnd,
} from "./episode-completions"

const completion = (over: Partial<EpisodeCompletion> = {}): EpisodeCompletion => ({
  slug: "an-episode",
  finishedAt: "2026-09-09T12:00:00.000Z",
  ...over,
})

describe("isEpisodeCompletion", () => {
  it("accepts a row the server sent", () => {
    expect(isEpisodeCompletion(completion())).toBe(true)
  })

  it("rejects anything that is not an object", () => {
    expect(isEpisodeCompletion(null)).toBe(false)
    expect(isEpisodeCompletion("an-episode")).toBe(false)
    expect(isEpisodeCompletion(undefined)).toBe(false)
  })

  it("rejects a row with no episode", () => {
    expect(isEpisodeCompletion({ finishedAt: "2026-09-09T12:00:00.000Z" })).toBe(false)
    expect(isEpisodeCompletion(completion({ slug: "" }))).toBe(false)
  })

  it("rejects a row whose time cannot be read", () => {
    expect(isEpisodeCompletion({ slug: "an-episode" })).toBe(false)
    expect(isEpisodeCompletion(completion({ finishedAt: "not a date" }))).toBe(false)
    expect(isEpisodeCompletion({ slug: "an-episode", finishedAt: 1757419200000 })).toBe(false)
  })
})

describe("completionFor", () => {
  it("finds the episode's own row", () => {
    const rows = [completion({ slug: "one" }), completion({ slug: "two" })]
    expect(completionFor(rows, "two")?.slug).toBe("two")
  })

  it("is undefined for an episode nobody marked", () => {
    expect(completionFor([completion({ slug: "one" })], "two")).toBeUndefined()
    expect(completionFor([], "one")).toBeUndefined()
  })
})

describe("newestFinishedFirst", () => {
  it("puts the most recent first", () => {
    const rows = newestFinishedFirst([
      completion({ slug: "older", finishedAt: "2026-09-01T00:00:00.000Z" }),
      completion({ slug: "newer", finishedAt: "2026-09-09T00:00:00.000Z" }),
    ])
    expect(rows.map(row => row.slug)).toEqual(["newer", "older"])
  })

  it("leaves the input alone", () => {
    const input = [
      completion({ slug: "older", finishedAt: "2026-09-01T00:00:00.000Z" }),
      completion({ slug: "newer", finishedAt: "2026-09-09T00:00:00.000Z" }),
    ]
    newestFinishedFirst(input)
    expect(input.map(row => row.slug)).toEqual(["older", "newer"])
  })

  it("sinks a row whose time cannot be read rather than throwing", () => {
    const rows = newestFinishedFirst([
      completion({ slug: "broken", finishedAt: "not a date" }),
      completion({ slug: "fine", finishedAt: "2026-09-09T00:00:00.000Z" }),
    ])
    expect(rows.map(row => row.slug)).toEqual(["fine", "broken"])
  })
})

describe("crossedSpokenEnd", () => {
  it("fires on the update that passes the end of the last line", () => {
    expect(crossedSpokenEnd(1799.8, 1800.05, 1800)).toBe(true)
    expect(crossedSpokenEnd(1799.8, 1800, 1800)).toBe(true)
  })

  it("does not fire before the end, or again once past it", () => {
    expect(crossedSpokenEnd(1799.5, 1799.8, 1800)).toBe(false)
    expect(crossedSpokenEnd(1800.05, 1800.3, 1800)).toBe(false)
  })

  it("does not fire with no spoken lines to measure against", () => {
    expect(crossedSpokenEnd(0, 9999, null)).toBe(false)
  })
})

describe("stoppedPastSpokenEnd", () => {
  it("is true for a stored position at or past the end of the last line", () => {
    expect(stoppedPastSpokenEnd(1800, 1800)).toBe(true)
    expect(stoppedPastSpokenEnd(1850, 1800)).toBe(true)
  })

  it("is false before it, with no position, or with nothing to measure against", () => {
    expect(stoppedPastSpokenEnd(1799.9, 1800)).toBe(false)
    expect(stoppedPastSpokenEnd(undefined, 1800)).toBe(false)
    expect(stoppedPastSpokenEnd(Number.NaN, 1800)).toBe(false)
    expect(stoppedPastSpokenEnd(1850, null)).toBe(false)
  })
})
