import { describe, expect, it } from "vitest"

import { MAX_POSITION_SECONDS, parseProgressPayload } from "./progress-payload"

const body = (over: Record<string, unknown> = {}) => ({
  slug: "an-episode",
  positionSeconds: 300,
  durationSeconds: 1800,
  ...over,
})

describe("parseProgressPayload", () => {
  it("accepts a well-formed write", () => {
    expect(parseProgressPayload(body())).toEqual({
      slug: "an-episode",
      positionSeconds: 300,
      durationSeconds: 1800,
    })
  })

  it("accepts a missing or null duration", () => {
    // "We never measured it" is a legitimate state; the progress bar renders nothing for it.
    expect(parseProgressPayload(body({ durationSeconds: null }))?.durationSeconds).toBeNull()
    const { durationSeconds, ...withoutDuration } = body()
    void durationSeconds
    expect(parseProgressPayload(withoutDuration)?.durationSeconds).toBeNull()
  })

  it("rejects an unusable duration rather than storing null", () => {
    /*
     * Silently nulling it would record "we never knew" for what is actually "the client sent
     * nonsense". Those read differently on a card, and only one of them is true.
     */
    for (const durationSeconds of ["1800", Number.NaN, Number.POSITIVE_INFINITY, -1]) {
      expect(parseProgressPayload(body({ durationSeconds }))).toBeNull()
    }
  })

  it("rejects a body that is not an object", () => {
    for (const bad of [null, undefined, "slug", 42, []]) {
      expect(parseProgressPayload(bad)).toBeNull()
    }
  })

  it("rejects a missing or empty slug", () => {
    for (const slug of [undefined, null, "", "   ", 42]) {
      expect(parseProgressPayload(body({ slug }))).toBeNull()
    }
  })

  it("rejects a position that is not a usable number", () => {
    for (const positionSeconds of ["300", Number.NaN, Number.POSITIVE_INFINITY, -1, undefined, null]) {
      expect(parseProgressPayload(body({ positionSeconds }))).toBeNull()
    }
  })

  it("caps the position so one bad write cannot draw a bar off the end of the card forever", () => {
    expect(parseProgressPayload(body({ positionSeconds: MAX_POSITION_SECONDS }))).not.toBeNull()
    expect(parseProgressPayload(body({ positionSeconds: MAX_POSITION_SECONDS + 1 }))).toBeNull()
  })

  it("accepts a position of zero, which is how a finished episode is reset", () => {
    expect(parseProgressPayload(body({ positionSeconds: 0 }))?.positionSeconds).toBe(0)
  })
})
