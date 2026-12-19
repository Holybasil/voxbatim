import assert from "node:assert/strict"
import { describe, it } from "node:test"

import { answeredType, placeAnswer } from "./practice-options.ts"

describe("answeredType", () => {
  it("calls a typed fill-in answered by picking an option a fill, and leaves the rest alone", () => {
    assert.equal(answeredType("cloze", { choice: 2, text: "pull off" }), "fill")
    assert.equal(answeredType("cloze", { choice: null, text: "pull off" }), "cloze")
    assert.equal(answeredType("cloze", null), "cloze")
    assert.equal(answeredType("meaning", { choice: 1 }), "meaning")
  })
})

describe("placeAnswer", () => {
  it("puts the right option at the given position with no explanation beside it", () => {
    const kept = [
      { text: "put off", whyWrong: "推迟。" },
      { text: "take on", whyWrong: "承担。" },
    ]
    assert.deepEqual(placeAnswer("pull off", kept, 1), {
      options: ["put off", "pull off", "take on"],
      answer: 1,
      whyWrong: ["推迟。", null, "承担。"],
    })
  })
})
