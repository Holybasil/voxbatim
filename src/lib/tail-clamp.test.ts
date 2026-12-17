import { describe, expect, it } from "vitest"

import { clampedText, largestFitting, wordPieces } from "./tail-clamp"

describe("wordPieces", () => {
  it("keeps each word's trailing space so the pieces join back to the text", () => {
    const text = "Inside the black box of AI: How"
    expect(wordPieces(text).join("")).toBe(text)
    expect(wordPieces(text)).toHaveLength(7)
  })

  it("returns nothing for blank text", () => {
    expect(wordPieces("   ")).toEqual([])
  })
})

describe("clampedText", () => {
  const words = wordPieces("How AI models actually think | Emmanuel Ameisen (Anthropic)")

  it("returns the whole text when every word is kept", () => {
    expect(clampedText(words, words.length)).toBe("How AI models actually think | Emmanuel Ameisen (Anthropic)")
  })

  it("ends a cut text with an ellipsis", () => {
    expect(clampedText(words, 3)).toBe("How AI models…")
  })

  it("drops a dangling separator or punctuation before the ellipsis", () => {
    expect(clampedText(words, 6)).toBe("How AI models actually think…")
    expect(clampedText(wordPieces("Inside the black box of AI: How"), 6)).toBe("Inside the black box of AI…")
  })

  it("shows only the ellipsis when no word fits", () => {
    expect(clampedText(words, 0)).toBe("…")
  })
})

describe("largestFitting", () => {
  it("returns the total when everything fits", () => {
    expect(largestFitting(9, () => true)).toBe(9)
  })

  it("finds the largest count that fits", () => {
    for (const limit of [0, 1, 4, 8]) expect(largestFitting(9, count => count <= limit)).toBe(limit)
  })

  it("asks only a logarithmic number of times", () => {
    let calls = 0
    largestFitting(1000, count => {
      calls += 1
      return count <= 321
    })
    expect(calls).toBeLessThanOrEqual(12)
  })
})
