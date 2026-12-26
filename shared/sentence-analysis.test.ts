import assert from "node:assert/strict"
import { describe, it } from "node:test"

import cases from "./sentence-analysis-cases.json" with { type: "json" }
import { analyzeMessage, locateGappedSpan, locateSpan, plannedMismatch } from "./sentence-analysis.ts"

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

const card = (surface: string, forms: string[] = []) => ({ surface, forms })

describe("plannedMismatch", () => {
  const sentence = "It is an honor and I don’t take that for granted."

  it("is null when the planned entries are the cards placed, whatever the case and quotes", () => {
    const cards = [card("Take That For Granted"), card("I don't")]
    assert.equal(plannedMismatch(["take that for granted", "I don’t"], cards, sentence), null)
    assert.equal(plannedMismatch([], [], sentence), null)
  })

  it("names a planned entry no card gave", () => {
    assert.deepEqual(
      plannedMismatch(["take that for granted", "an honor"], [card("take that for granted")], sentence),
      {
        notGiven: ["an honor"],
        unplanned: [],
      },
    )
  })

  it("names a card given without being planned", () => {
    const cards = [card("take that for granted"), card("an honor")]
    assert.deepEqual(plannedMismatch(["take that for granted"], cards, sentence), {
      notGiven: [],
      unplanned: ["an honor"],
    })
  })

  it("counts a card the sentence does not hold as not given", () => {
    assert.deepEqual(plannedMismatch(["suitable"], [card("suitable", ["suitable for"])], sentence), {
      notGiven: ["suitable"],
      unplanned: [],
    })
  })
})
