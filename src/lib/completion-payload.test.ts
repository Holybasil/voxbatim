import { describe, expect, it } from "vitest"

import { parseCompletionPayload } from "./completion-payload"
import { MAX_ID_LENGTH } from "./units-payload"

describe("parseCompletionPayload", () => {
  it("takes the episode out of a usable body", () => {
    expect(parseCompletionPayload({ slug: "an-episode" })).toEqual({ slug: "an-episode" })
  })

  it("trims, because a slug with an edge space names nothing", () => {
    expect(parseCompletionPayload({ slug: "  an-episode  " })).toEqual({ slug: "an-episode" })
  })

  it("rejects a body that is not an object", () => {
    expect(parseCompletionPayload(null)).toBeNull()
    expect(parseCompletionPayload("an-episode")).toBeNull()
    expect(parseCompletionPayload(undefined)).toBeNull()
  })

  it("rejects a missing or empty slug", () => {
    expect(parseCompletionPayload({})).toBeNull()
    expect(parseCompletionPayload({ slug: "" })).toBeNull()
    expect(parseCompletionPayload({ slug: "   " })).toBeNull()
    expect(parseCompletionPayload({ slug: 7 })).toBeNull()
  })

  it("rejects a slug past the shared ceiling", () => {
    expect(parseCompletionPayload({ slug: "a".repeat(MAX_ID_LENGTH) })).not.toBeNull()
    expect(parseCompletionPayload({ slug: "a".repeat(MAX_ID_LENGTH + 1) })).toBeNull()
  })

  it("ignores anything else the body carries, including a time", () => {
    expect(parseCompletionPayload({ slug: "an-episode", finishedAt: "1999-01-01T00:00:00.000Z" })).toEqual({
      slug: "an-episode",
    })
    expect(parseCompletionPayload({ slug: "an-episode", userId: "someone-else" })).toEqual({ slug: "an-episode" })
  })
})
