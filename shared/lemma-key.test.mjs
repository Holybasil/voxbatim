import assert from "node:assert/strict"
import { describe, it } from "node:test"

import { lemmaKey } from "./lemma-key.ts"
import cases from "./sentence-analysis-cases.json" with { type: "json" }

describe("lemmaKey", () => {
  it("agrees with every shared case", () => {
    for (const [input, expected] of cases.lemmaKeyCases) assert.equal(lemmaKey(input), expected)
  })
})
