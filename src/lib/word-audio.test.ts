import { describe, expect, it } from "vitest"

import { PREFETCH_WORDS, wordsToFetch } from "./word-audio"

const hint = (say: string | null) => ({ parts: [], phonetic: false, message: "", say })

describe("wordsToFetch", () => {
  it("takes the line's dark words in order, each once, skipping lit words and words with nothing to say", () => {
    expect(wordsToFetch([null, hint("candidate"), hint(null), hint("manager"), hint("candidate")], new Set())).toEqual([
      "candidate",
      "manager",
    ])
  })

  it("leaves out words already fetched or on their way", () => {
    expect(wordsToFetch([hint("candidate"), hint("manager")], new Set(["candidate"]))).toEqual(["manager"])
  })

  it("takes at most the first eight", () => {
    const hints = Array.from({ length: 12 }, (_, i) => hint(`word${"abcdefghijkl"[i]}`))
    expect(wordsToFetch(hints, new Set())).toHaveLength(PREFETCH_WORDS)
    expect(wordsToFetch(hints, new Set())[7]).toBe("wordh")
  })
})
