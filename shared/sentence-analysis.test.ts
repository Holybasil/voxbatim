import assert from "node:assert/strict"
import { describe, it } from "node:test"

import cases from "./sentence-analysis-cases.json" with { type: "json" }
import { analyzeMessage, locateGappedSpan, locateSpan } from "./sentence-analysis.ts"

describe("locateSpan", () => {
  it("agrees with every shared case", () => {
    for (const [surface, sentence, expected] of cases.locateSpanCases as [string, string, string | null][]) {
      assert.equal(locateSpan(surface, sentence), expected)
    }
  })
})

describe("locateGappedSpan", () => {
  it("agrees with every shared case", () => {
    for (const [surface, sentence, expected] of cases.gappedSpanCases as [string, string, string | null][]) {
      assert.equal(locateGappedSpan(surface, sentence), expected)
    }
  })
})

describe("analyzeMessage", () => {
  it("matches the shared example", () => {
    assert.equal(analyzeMessage(cases.analyzeMessageCase.input), cases.analyzeMessageCase.expected)
  })
})
