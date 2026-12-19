import assert from "node:assert/strict"
import { describe, it } from "node:test"

import { askWaits, episodeTime, sumUsage, weighted } from "./night-usage.ts"

const usage = (id, u, timestamp = "2026-11-04T01:00:00Z", content: object[] = []) => ({
  type: "assistant",
  timestamp,
  message: { id, usage: u, content },
})

describe("weighted", () => {
  it("prices every kind of token against an uncached input token", () => {
    assert.equal(weighted({ input: 10, read: 100, write1h: 10, write5m: 4, output: 2 }), 10 + 5 + 20 + 5 + 10)
  })
})

describe("sumUsage", () => {
  it("counts one response once, though the transcript repeats it per content block", () => {
    const u = { input_tokens: 2, cache_read_input_tokens: 0, cache_creation_input_tokens: 43979, output_tokens: 104 }
    const entries = [usage("m1", u), usage("m1", u), usage("m2", { ...u, cache_creation_input_tokens: 0 })]

    const sum = sumUsage(entries)

    assert.equal(sum.turns, 2)
    assert.equal(sum.output, 208)
  })

  it("splits cache writes by lifetime when the transcript says which", () => {
    const sum = sumUsage([
      usage("m1", {
        input_tokens: 0,
        cache_read_input_tokens: 0,
        cache_creation_input_tokens: 30,
        cache_creation: { ephemeral_1h_input_tokens: 20, ephemeral_5m_input_tokens: 10 },
        output_tokens: 0,
      }),
    ])

    assert.equal(sum.write1h, 20)
    assert.equal(sum.write5m, 10)
  })
})

const ask = (id: string, at?: string) => usage(`a-${id}`, {}, at, [{ type: "tool_use", id, name: "AskUserQuestion" }])
const answer = (id: string, at?: string) => ({
  type: "user",
  timestamp: at,
  message: { content: [{ type: "tool_result", tool_use_id: id }] },
})

describe("askWaits", () => {
  it("pairs each question with its answer", () => {
    const waits = askWaits([
      ask("q1", "2026-11-04T01:00:00Z"),
      answer("q1", "2026-11-04T01:03:00Z"),
      ask("q2", "2026-11-04T01:20:00Z"),
      answer("q2", "2026-11-04T01:21:00Z"),
    ])

    assert.deepEqual(
      waits.map(w => w.seconds),
      [180, 60],
    )
  })

  it("ignores the untimed request copies the transcript keeps of each question and answer", () => {
    const copy = entry => ({ ...entry, type: "api-request-blob", timestamp: undefined })
    const waits = askWaits([
      ask("q1", "2026-11-04T01:00:00Z"),
      answer("q1", "2026-11-04T01:03:00Z"),
      copy(ask("q1")),
      copy(answer("q1")),
    ])

    assert.deepEqual(
      waits.map(w => w.seconds),
      [180],
    )
  })

  it("leaves out a question nobody answered", () => {
    assert.equal(askWaits([ask("q1", "2026-11-04T01:00:00Z")]).length, 0)
  })
})

describe("episodeTime", () => {
  it("runs from the first answer to the last question, minus the waits in between", () => {
    const waits = [
      { askedAt: Date.parse("2026-11-04T01:00:00Z"), answeredAt: Date.parse("2026-11-04T01:03:00Z"), seconds: 180 },
      { askedAt: Date.parse("2026-11-04T01:10:00Z"), answeredAt: Date.parse("2026-11-04T01:12:00Z"), seconds: 120 },
      { askedAt: Date.parse("2026-11-04T01:30:00Z"), answeredAt: Date.parse("2026-11-04T01:31:00Z"), seconds: 60 },
    ]

    assert.equal(episodeTime(waits), 27 * 60 - 120)
  })

  it("is null without a question before and after the work", () => {
    assert.equal(episodeTime([]), null)
  })
})
