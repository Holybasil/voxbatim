import { describe, expect, it } from "vitest"

import { shadowParts } from "./shadow-caption"

describe("shadowParts", () => {
  const text = "I often tell it,  you know, build a prototype first."
  const lit = [true, false, true, true, true, true, true, true, false, true]
  const offsets = [0, 100, 200, 300, 400, 500, 600, 700, 800, 900]
  const words = (parts: ReturnType<typeof shadowParts>) => parts.filter(part => part.word !== null)

  it("rejoins to the caption byte for byte, one part per word with a stable index", () => {
    const parts = shadowParts({ text, lit, offsets, elapsedMs: 250, picked: 1 })
    expect(parts.map(part => part.text).join("")).toBe(text)
    expect(words(parts).map(part => part.word)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9])
  })

  it("dims the words not lit", () => {
    const parts = shadowParts({ text, lit, offsets: null, elapsedMs: null, picked: null })
    expect(parts.filter(part => part.dim).map(part => part.text)).toEqual(["often", "prototype"])
    expect(parts.every(part => part.spoken === null)).toBe(true)
  })

  it("keeps the picked word picked while the original sweeps through the line", () => {
    for (const elapsedMs of [0, 150, 450, 950]) {
      const parts = words(shadowParts({ text, lit, offsets, elapsedMs, picked: 8 }))
      expect(parts.filter(part => part.picked).map(part => part.text)).toEqual(["prototype"])
    }
    const parts = words(shadowParts({ text, lit, offsets, elapsedMs: 250, picked: 8 }))
    expect(parts.map(part => part.spoken)).toEqual([true, true, true, false, false, false, false, false, false, false])
  })

  it("has no dims when the verdict does not have one entry per word", () => {
    const parts = shadowParts({ text, lit: [true, false], offsets: null, elapsedMs: null, picked: null })
    expect(parts.some(part => part.dim)).toBe(false)
  })

  it("has no sweep when the word times do not fit the words", () => {
    const parts = shadowParts({ text, lit, offsets: [0, 1], elapsedMs: 5, picked: null })
    expect(parts.every(part => part.spoken === null)).toBe(true)
  })
})
