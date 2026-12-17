import { describe, expect, it } from "vitest"

import { byteRange, sayable, wordSsml } from "./azure-tts"

describe("wordSsml", () => {
  it("reads the word in Ava's voice, 20% slower", () => {
    expect(wordSsml("candidate")).toBe(
      '<speak version="1.0" xml:lang="en-US"><voice name="en-US-AvaNeural"><prosody rate="-20%">candidate</prosody></voice></speak>',
    )
  })

  it("escapes what XML would read as markup", () => {
    expect(wordSsml("don't")).toContain("don&apos;t")
  })
})

describe("sayable", () => {
  it("takes a lower-case word with apostrophes or hyphens", () => {
    expect(["candidate", "don't", "hands-on"].map(sayable)).toEqual([true, true, true])
  })

  it("refuses anything else", () => {
    expect(["", "Candidate", "2026", "a b", "<x>", "-on", "a".repeat(41)].map(sayable)).toEqual([
      false,
      false,
      false,
      false,
      false,
      false,
      false,
    ])
  })
})

describe("byteRange", () => {
  it("reads a single range the way iPad's audio element asks for one", () => {
    expect(byteRange("bytes=0-1", 100)).toEqual({ start: 0, end: 1 })
    expect(byteRange("bytes=10-", 100)).toEqual({ start: 10, end: 99 })
    expect(byteRange("bytes=-5", 100)).toEqual({ start: 95, end: 99 })
    expect(byteRange("bytes=50-500", 100)).toEqual({ start: 50, end: 99 })
  })

  it("is the whole file for no header or one it does not read", () => {
    expect(byteRange(null, 100)).toBeNull()
    expect(byteRange("bytes=0-1, 5-6", 100)).toBeNull()
    expect(byteRange("items=0-1", 100)).toBeNull()
  })

  it("cannot be met past the end", () => {
    expect(byteRange("bytes=100-", 100)).toBe("unsatisfiable")
    expect(byteRange("bytes=5-2", 100)).toBe("unsatisfiable")
  })
})
