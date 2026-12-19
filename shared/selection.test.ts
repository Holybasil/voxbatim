import assert from "node:assert/strict"
import { describe, it } from "node:test"

import { deriveKind, isWithinSentence, normalizeSelectedText } from "./selection.ts"

const SENTENCE = "So I think honest communication always lands."

describe("normalizeSelectedText", () => {
  it("trims the edges", () => {
    // Double-tapping a word on iOS routinely drags the trailing space in with it.
    assert.equal(normalizeSelectedText("  honest communication \n"), "honest communication")
  })

  it("collapses internal whitespace, including the newlines a wrapped line introduces", () => {
    assert.equal(normalizeSelectedText("honest\n  communication"), "honest communication")
  })

  it("folds a non-breaking space like any other whitespace", () => {
    // Spelled out rather than pasted in. An invisible U+00A0 in the source is one "tidy up" away
    // from becoming a plain space, and the test would keep passing while testing nothing.
    const nbsp = String.fromCharCode(0xa0)

    assert.equal(normalizeSelectedText(`honest${nbsp}communication`), "honest communication")
  })

  it("returns an empty string for whitespace-only input", () => {
    assert.equal(normalizeSelectedText(" \n\t "), "")
  })
})

describe("deriveKind", () => {
  it("calls a selection that covers the whole sentence a sentence", () => {
    assert.equal(deriveKind(SENTENCE, SENTENCE), "sentence")
  })

  it("ignores whitespace differences when deciding", () => {
    assert.equal(deriveKind(`  ${SENTENCE}  `, SENTENCE), "sentence")
  })

  it("calls anything shorter a selection", () => {
    assert.equal(deriveKind("honest communication", SENTENCE), "selection")
  })
})

describe("isWithinSentence", () => {
  it("accepts a substring", () => {
    assert.equal(isWithinSentence("honest communication", SENTENCE), true)
  })

  it("rejects text that is not in the sentence at all", () => {
    // What a selection spanning two caption rows looks like by the time it reaches here.
    assert.equal(isWithinSentence("always lands. And then", SENTENCE), false)
  })

  it("rejects the Chinese translation rendered under the same row", () => {
    assert.equal(isWithinSentence("坦诚沟通", SENTENCE), false)
  })

  it("compares on normalized whitespace, so a selection spanning a wrap still matches", () => {
    assert.equal(isWithinSentence("honest\n communication", SENTENCE), true)
  })

  it("rejects an empty selection rather than matching everything", () => {
    // "".includes("") is true, which would let a collapsed selection through as a valid unit.
    assert.equal(isWithinSentence("   ", SENTENCE), false)
  })
})
