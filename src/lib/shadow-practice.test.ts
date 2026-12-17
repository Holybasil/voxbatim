import { describe, expect, it } from "vitest"

import type { ShadowWord } from "./mentor-overview"
import { canNext, choose, currentLines, heard, next, othersLeft, startShadow } from "./shadow-practice"

const line = (sentence: string) => ({ slug: "ep", sentence, zh: null })

const WORDS: ShadowWord[] = [
  {
    word: "candidate",
    noteZh: "中间的 /dɪ/ 常被吞掉。",
    kind: "dropped",
    sound: "dɪ",
    lines: [line("One candidate."), line("Two candidates came."), line("Every candidate left.")],
  },
  { word: "curious", noteZh: "", kind: "sound", sound: "i", lines: [line("I was curious about it.")] },
  { word: "manager", noteZh: "", kind: "sound", sound: "n", lines: [line("The manager said no.")] },
]

const START = { overviewId: "o1", week: "2026-12-07", words: WORDS, word: "candidate" }

describe("shadow practice", () => {
  it("starts on the word's first line and shows only that line", () => {
    const state = startShadow(START)
    expect(state.word).toBe("candidate")
    expect(currentLines(state).map(entry => entry.sentence)).toEqual(["One candidate."])
  })

  it("does not move on until the line has a result or cannot be found", () => {
    const state = startShadow(START)
    expect(canNext(state)).toBe(false)
    expect(next(state)).toBe(state)
    const read = heard(state, "One candidate.")
    expect(canNext(read)).toBe(true)
    expect(currentLines(next(read)).map(entry => entry.sentence)).toEqual(["One candidate.", "Two candidates came."])
  })

  it("finishes the word after the Next on its last line", () => {
    let state = startShadow(START)
    for (const { sentence } of WORDS[0].lines) state = next(heard(state, sentence))
    expect(state.done).toBe(true)
    expect(currentLines(state)).toHaveLength(3)
    expect(othersLeft(state)).toEqual(["curious", "manager"])
  })

  it("starts another word from its first line and keeps where the first one was", () => {
    const first = next(heard(startShadow(START), "One candidate."))
    const other = choose(first, "curious")
    expect(other.word).toBe("curious")
    expect(other.done).toBe(false)
    expect(currentLines(other).map(entry => entry.sentence)).toEqual(["I was curious about it."])
    const back = choose(other, "candidate")
    expect(currentLines(back)).toHaveLength(2)
    expect(canNext(back)).toBe(false)
  })

  it("leaves out the words already finished when offering more", () => {
    let state = startShadow({ ...START, word: "curious" })
    state = next(heard(state, "I was curious about it."))
    state = choose(state, "manager")
    state = next(heard(state, "The manager said no."))
    expect(othersLeft(state)).toEqual(["candidate"])
  })

  it("leaves out the words a later take already read clearly", () => {
    const words = WORDS.map(entry => ({ ...entry, done: entry.word === "manager" }))
    expect(othersLeft(startShadow({ ...START, words }))).toEqual(["curious"])
  })

  it("ignores a result for a line of another word", () => {
    const state = startShadow(START)
    expect(heard(state, "I was curious about it.")).toBe(state)
  })
})
