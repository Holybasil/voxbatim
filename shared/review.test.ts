import assert from "node:assert/strict"
import { describe, it } from "node:test"

import cases from "./review-cases.json" with { type: "json" }
import { clozeParts, latestContent, pickExercise, spanIndex, tokenize, tokensOf } from "./review.ts"

describe("clozeParts (review-cases.json)", () => {
  for (const { name, sentence, span, forms, blanks } of cases.clozeParts)
    it(name, () => {
      const parts = clozeParts(sentence, span, forms)
      if (blanks === null) return assert.equal(parts, null)
      assert.equal(parts!.map(part => part.text).join(""), sentence)
      assert.deepEqual(
        parts!.filter(part => part.blank).map(part => part.text),
        blanks,
      )
    })
})

describe("pickExercise (review-cases.json)", () => {
  for (const { kind, ...input } of cases.pickExercise)
    it(`${JSON.stringify(input)} → ${kind}`, () =>
      assert.equal(pickExercise(input as Parameters<typeof pickExercise>[0]), kind))
})

describe("pickExercise without a translation language", () => {
  const input = { source: "own" as const, repeat: false, fuseTripped: false, clozeable: true, translates: false }
  it("asks only for the hidden words", () => {
    assert.equal(pickExercise(input), "cloze")
    assert.equal(pickExercise({ ...input, clozeable: false }), null)
    assert.equal(pickExercise({ ...input, source: "generated" }), null)
  })
})

describe("tokenize", () => {
  it("folds case and curly apostrophes and strips edge punctuation, keeping where each word sits", () => {
    assert.deepEqual(tokenize("“We’d” go."), [
      { word: "we'd", start: 1, end: 5 },
      { word: "go", start: 7, end: 9 },
    ])
    const text = "“We’d priced-in it,” he said."
    const tokens = tokenize(text)
    assert.deepEqual(
      tokens.map(token => token.word),
      ["we'd", "priced-in", "it", "he", "said"],
    )
    for (const token of tokens) assert.deepEqual(tokensOf(text.slice(token.start, token.end)), [token.word])
  })
})

describe("latestContent", () => {
  it("takes the row whose card content changed last, not the one saved last", () => {
    const rows = [
      { contentUpdatedAt: "2026-11-02T00:00:00.000Z", createdAt: "2026-10-01T00:00:00.000Z", senseZh: "new" },
      { contentUpdatedAt: "2026-11-01T00:00:00.000Z", createdAt: "2026-10-05T00:00:00.000Z", senseZh: "old" },
    ]
    assert.equal(latestContent(rows)!.senseZh, "new")
  })

  it("falls back to the later save when the content times tie, as for rows that predate the column", () => {
    const first = { contentUpdatedAt: "2026-10-01T00:00:00.000Z", createdAt: "2026-10-01T00:00:00.000Z", senseZh: "先" }
    const second = {
      contentUpdatedAt: "2026-10-01T00:00:00.000Z",
      createdAt: "2026-10-02T00:00:00.000Z",
      senseZh: "后",
    }
    assert.equal(latestContent([second, first])!.senseZh, "后")
    assert.equal(latestContent([]), undefined)
  })
})

describe("spanIndex", () => {
  it("finds the span only as whole words", () => {
    assert.equal(spanIndex("Let's settle this, set it up", "set"), 19)
    assert.equal(spanIndex("upset", "set"), -1)
    assert.equal(spanIndex("Well, to be fair.", "to be fair."), 6)
  })
})
