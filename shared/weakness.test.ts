import assert from "node:assert/strict"
import { describe, it } from "node:test"

import { WEAKNESSES, WEAKNESS_NAMES, isWeakness } from "./weakness.ts"

describe("weakness", () => {
  it("names every weakness and knows only those", () => {
    assert.deepEqual(Object.keys(WEAKNESS_NAMES), [...WEAKNESSES])
    assert.ok(isWeakness("confusion"))
    assert.ok(!isWeakness("pattern"))
    assert.ok(!isWeakness(null))
  })
})
