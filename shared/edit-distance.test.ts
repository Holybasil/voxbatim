import assert from "node:assert/strict"
import { describe, it } from "node:test"

import { editDistance } from "./edit-distance.ts"

describe("editDistance", () => {
  it("counts the letters to insert, delete or change", () => {
    assert.equal(editDistance("moly", "molly"), 1)
    assert.equal(editDistance("kitten", "sitting"), 3)
    assert.equal(editDistance("", "abc"), 3)
    assert.equal(editDistance("same", "same"), 0)
  })
})
