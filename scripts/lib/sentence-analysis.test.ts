import assert from "node:assert/strict"
import { describe, it } from "node:test"

import { matchesSchema } from "../../shared/sentence-analysis.ts"
import { ANALYZE_SCHEMA, isAnalysis } from "./sentence-analysis.ts"

describe("isAnalysis", () => {
  const expression = {
    surface: "artifact of",
    lemma: "artifact of sth",
    pos: "noun",
    type: "collocation",
    sense_zh: "……的产物",
    note_zh: "说明",
    forms: ["artifact of", "artifacts of"],
    example_en: "It is an artifact of history.",
    example_zh: "这是历史的产物。",
  }
  const analysis = {
    meaning_zh: "语境义",
    clean_en: "It is an artifact of the process.",
    expressions: [expression],
    grammar: [],
    confusables: [],
  }

  it("accepts a complete analysis and rejects a damaged one", () => {
    assert.equal(isAnalysis(analysis), true)
    assert.equal(isAnalysis({ ...analysis, translation_zh: "译文" }), false)
    assert.equal(isAnalysis({ ...analysis, expressions: [{ ...expression, type: "slang" }] }), false)
    assert.equal(isAnalysis({ ...analysis, extra: 1 }), false)
    assert.equal(matchesSchema(1, ANALYZE_SCHEMA), false)
  })
})
