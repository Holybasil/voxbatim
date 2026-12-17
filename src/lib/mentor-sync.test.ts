import { afterEach, describe, expect, it, vi } from "vitest"

import { streamResponse } from "./mentor-stream"
import type { AnalysisRequest } from "./sentence-analysis"

const REQUEST: AnalysisRequest = {
  slug: "why-having-hobbies",
  sentenceText: "He took it off.",
  episodeName: "Why having hobbies",
  before: [],
  after: [],
}

const DONE = {
  status: "done",
  analysis: { meaning_zh: "他把它摘了。", expressions: [], grammar: [], confusables: [] },
  messages: [],
}

const plain = (body: unknown) => new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } })

const fetchedWith = async (response: () => Response) => {
  vi.resetModules()
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => response()),
  )
  const sync = await import("./mentor-sync")
  await (sync.analysisQuery(REQUEST).queryFn as () => Promise<unknown>)()
  return sync.wasGenerated(REQUEST.slug, REQUEST.sentenceText)
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe("wasGenerated", () => {
  it("is false for an analysis that was already stored", async () => {
    expect(await fetchedWith(() => plain(DONE))).toBe(false)
  })

  it("is true for an analysis that streamed on this visit", async () => {
    const streamed = () =>
      streamResponse(async send => {
        send({ type: "delta", text: '{"meaning_zh":' })
        send({ type: "done", payload: DONE })
      })
    expect(await fetchedWith(streamed)).toBe(true)
  })

  it("is true for an analysis that was pending", async () => {
    expect(await fetchedWith(() => plain({ status: "pending" }))).toBe(true)
  })

  it("is false before anything was fetched", async () => {
    vi.resetModules()
    const { wasGenerated } = await import("./mentor-sync")
    expect(wasGenerated(REQUEST.slug, REQUEST.sentenceText)).toBe(false)
  })
})

describe("post", () => {
  const failureFor = async (response: Response) => {
    vi.resetModules()
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => response),
    )
    const sync = await import("./mentor-sync")
    return sync.post("/api/mentor/analysis", REQUEST, "draft").then(
      () => null,
      error => sync.failureOf(error),
    )
  }

  it("tells a mentor that is not set up from one that failed", async () => {
    const notSetUp = { error: "not-set-up", feature: "mentor", needs: ["ANT_KEY"] }
    expect(await failureFor(Response.json(notSetUp, { status: 501 }))).toBe("not-set-up")
    expect(await failureFor(Response.json({ error: "model" }, { status: 502 }))).toBe("model")
    expect(await failureFor(Response.json({ error: "fuse" }, { status: 429 }))).toBe("fuse")
  })

  it("does not take any 501 for a missing key", async () => {
    expect(await failureFor(Response.json({ error: "something else" }, { status: 501 }))).toBe("unreachable")
  })
})
