import assert from "node:assert/strict"
import { describe, it } from "node:test"

import { isRecord } from "./guards.ts"

describe("isRecord", () => {
  it("is true only for a plain object, not null or an array", () => {
    assert.equal(isRecord({}), true)
    assert.equal(isRecord({ a: 1 }), true)
    for (const value of [null, undefined, [], [1], "x", 1, true]) assert.equal(isRecord(value), false)
  })
})
