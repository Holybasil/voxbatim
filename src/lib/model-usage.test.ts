import { describe, expect, it } from "vitest"

import { failedUsageRow, usageRow } from "./model-usage"

const message = {
  model: "claude-sonnet-5-5",
  stop_reason: "end_turn",
  usage: {
    input_tokens: 1200,
    output_tokens: 340,
    cache_creation_input_tokens: 2048,
    cache_read_input_tokens: 0,
  },
}

describe("usageRow", () => {
  it("maps every token count of the answer", () => {
    expect(usageRow("chat", message)).toEqual({
      kind: "chat",
      model: "claude-sonnet-5-5",
      stopReason: "end_turn",
      inputTokens: 1200,
      outputTokens: 340,
      cacheWriteTokens: 2048,
      cacheReadTokens: 0,
    })
  })

  it("records null cache counts as zero", () => {
    const row = usageRow("ask", {
      ...message,
      usage: { ...message.usage, cache_creation_input_tokens: null, cache_read_input_tokens: null },
    })
    expect(row.cacheWriteTokens).toBe(0)
    expect(row.cacheReadTokens).toBe(0)
  })
})

describe("failedUsageRow", () => {
  it("marks a stream that broke off as error and leaves its output unknown", () => {
    const partial = { ...message, stop_reason: null, usage: { ...message.usage, output_tokens: 1 } }
    expect(failedUsageRow("grade", partial)).toEqual({
      kind: "grade",
      model: "claude-sonnet-5-5",
      stopReason: "error",
      inputTokens: 1200,
      outputTokens: null,
      cacheWriteTokens: 2048,
      cacheReadTokens: 0,
    })
  })
})
