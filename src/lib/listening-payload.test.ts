import { describe, expect, it } from "vitest"

import { MAX_LISTENING_SECONDS, parseListeningPayload } from "./listening-payload"
import { MAX_ID_LENGTH } from "./units-payload"

describe("parseListeningPayload", () => {
  it("takes the episode and the seconds out of a usable body", () => {
    expect(parseListeningPayload({ slug: "an-episode", seconds: 15.2 })).toEqual({ slug: "an-episode", seconds: 15.2 })
  })

  it("trims the slug", () => {
    expect(parseListeningPayload({ slug: "  an-episode  ", seconds: 15 })).toEqual({ slug: "an-episode", seconds: 15 })
  })

  it("rejects a body that is not an object", () => {
    expect(parseListeningPayload(null)).toBeNull()
    expect(parseListeningPayload("an-episode")).toBeNull()
    expect(parseListeningPayload(undefined)).toBeNull()
  })

  it("rejects a missing, empty or overlong slug", () => {
    expect(parseListeningPayload({ seconds: 15 })).toBeNull()
    expect(parseListeningPayload({ slug: "   ", seconds: 15 })).toBeNull()
    expect(parseListeningPayload({ slug: 7, seconds: 15 })).toBeNull()
    expect(parseListeningPayload({ slug: "a".repeat(MAX_ID_LENGTH), seconds: 15 })).not.toBeNull()
    expect(parseListeningPayload({ slug: "a".repeat(MAX_ID_LENGTH + 1), seconds: 15 })).toBeNull()
  })

  it("rejects seconds that are not a positive finite number", () => {
    for (const seconds of [0, -1, Number.NaN, Number.POSITIVE_INFINITY, "15", null, undefined]) {
      expect(parseListeningPayload({ slug: "an-episode", seconds })).toBeNull()
    }
  })

  it("rejects seconds past the ceiling", () => {
    expect(parseListeningPayload({ slug: "an-episode", seconds: MAX_LISTENING_SECONDS })).not.toBeNull()
    expect(parseListeningPayload({ slug: "an-episode", seconds: MAX_LISTENING_SECONDS + 1 })).toBeNull()
  })

  it("ignores anything else the body carries, including a time", () => {
    expect(
      parseListeningPayload({ slug: "an-episode", seconds: 15, listenedAt: "1999-01-01T00:00:00.000Z", userId: "x" }),
    ).toEqual({ slug: "an-episode", seconds: 15 })
  })
})
