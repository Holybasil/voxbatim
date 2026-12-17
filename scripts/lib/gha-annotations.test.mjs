import assert from "node:assert/strict"
import { describe, it } from "node:test"

import { annotationLines } from "./gha-annotations.mjs"

describe("annotationLines", () => {
  it("prints nothing when nothing went wrong", () => {
    assert.deepEqual(annotationLines("Mentor daily", []), [])
  })

  it("folds repeats into one line with a count, errors before warnings", () => {
    const err = { level: "error", message: "Day records: claude exited 1: limit reached" }
    assert.deepEqual(annotationLines("Mentor daily", [{ level: "warning", message: "w" }, err, err, err, err]), [
      "::error title=Mentor daily::Day records: claude exited 1: limit reached (4×)",
      "::warning title=Mentor daily::w",
    ])
  })

  it("escapes what would end or split the command", () => {
    assert.deepEqual(annotationLines("a:b,c", [{ level: "error", message: "50%\nnext\r" }]), [
      "::error title=a%3Ab%2Cc::50%25%0Anext%0D",
    ])
  })

  it("keeps each level within GitHub's ten annotations per step", () => {
    const notes = Array.from({ length: 12 }, (_, i) => ({ level: "error", message: `e${i}` }))
    const lines = annotationLines("t", notes)
    assert.equal(lines.length, 10)
    assert.equal(lines.at(-1), "::error title=t::3 more, see the log")
  })
})
