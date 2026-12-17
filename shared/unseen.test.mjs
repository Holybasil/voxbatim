import assert from "node:assert/strict"
import { describe, it } from "node:test"

import { unseenCount } from "./unseen.ts"

describe("unseenCount", () => {
  it("counts an unseen day that has content and an unseen week", () => {
    assert.equal(unseenCount({ day: { seen: false, empty: false }, week: { seen: false } }), 2)
  })
  it("skips a seen or empty day, a seen week, and missing ones", () => {
    assert.equal(unseenCount({ day: { seen: true, empty: false }, week: { seen: true } }), 0)
    assert.equal(unseenCount({ day: { seen: false, empty: true }, week: null }), 0)
    assert.equal(unseenCount({ day: null, week: { seen: false } }), 1)
    assert.equal(unseenCount({ day: null, week: null }), 0)
  })
})
