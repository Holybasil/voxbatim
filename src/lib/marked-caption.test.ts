import { describe, expect, it } from "vitest"

import { type CaptionPart, timedCaption } from "./caption-words"
import { type MarkedRun, markParts, markSpans } from "./marked-caption"

const whole = (text: string): CaptionPart[] => [{ text, spoken: null }]
const rejoin = (runs: MarkedRun[]) =>
  runs
    .flatMap(run => run.parts)
    .map(part => part.text)
    .join("")
const markedText = (runs: MarkedRun[]) =>
  runs
    .filter(run => run.marked)
    .flatMap(run => run.parts)
    .map(part => part.text)
    .join("")

describe("markParts", () => {
  const sentence = "It was a happenstance and in real life."

  it("returns one unmarked run when the whole sentence was saved", () => {
    const runs = markParts(whole(sentence), null)
    expect(runs).toEqual([{ marked: false, parts: whole(sentence) }])
  })

  it("returns one unmarked run when the phrase is no longer in the sentence", () => {
    // Only reachable if the transcript was re-split. The card rendered the plain sentence before
    // any of this existed and must keep doing so.
    const runs = markParts(whole(sentence), "words that are not there")
    expect(runs).toHaveLength(1)
    expect(runs[0].marked).toBe(false)
    expect(rejoin(runs)).toBe(sentence)
  })

  it("splits an untimed sentence into before / mark / after", () => {
    const runs = markParts(whole(sentence), "happenstance")

    expect(runs.map(run => run.marked)).toEqual([false, true, false])
    expect(markedText(runs)).toBe("happenstance")
    expect(rejoin(runs)).toBe(sentence)
  })

  it("drops the empty run when the phrase starts or ends the sentence", () => {
    expect(markParts(whole(sentence), "It was").map(run => run.marked)).toEqual([true, false])
    expect(markParts(whole(sentence), "real life.").map(run => run.marked)).toEqual([false, true])
    expect(markParts(whole(sentence), sentence).map(run => run.marked)).toEqual([true])
  })

  it("keeps the mark contiguous across several timed words", () => {
    // The point of returning runs rather than per-part flags: adjacent <mark> elements would break
    // the yellow underline into segments with visible gaps between them.
    const offsets = sentence.split(/\s+/).map((_, i) => i * 300)
    const parts = timedCaption(sentence, offsets, 99_000) as CaptionPart[]
    const runs = markParts(parts, "happenstance and in real")

    expect(runs.filter(run => run.marked)).toHaveLength(1)
    expect(markedText(runs)).toBe("happenstance and in real")
    expect(rejoin(runs)).toBe(sentence)
  })

  it("reproduces the sentence byte for byte, including the spaces", () => {
    /*
     * The same invariant caption-words.ts carries. Here the parts are cut twice — once by word and
     * again at the phrase's edges — so a lost or rebuilt space has two chances to creep in, and it
     * would be invisible on screen right up until something tried to match on the text.
     */
    for (const [text, phrase] of [
      ["So  —  two   spaces here.", "two   spaces"],
      [" leading and trailing ", "and"],
      ["One", "One"],
      ["Hyphenated-word inside.", "ated-word ins"],
    ]) {
      const offsets = text
        .split(/\s+/)
        .filter(Boolean)
        .map((_, i) => i * 100)
      const parts = timedCaption(text, offsets, 50) as CaptionPart[]
      expect(parts).not.toBeNull()

      const runs = markParts(parts, phrase)
      expect(rejoin(runs)).toBe(text)
      expect(markedText(runs)).toBe(phrase)
    }
  })

  it("cuts a word in half when the phrase starts mid-word, without changing what was spoken", () => {
    // A drag-selection is normalised but not snapped to word boundaries, so this is representable.
    // Both halves keep the word's own spoken state — the cut is about the underline, not the voice.
    const parts = timedCaption("Transparency matters.", [0, 900], 100) as CaptionPart[]
    const runs = markParts(parts, "parency")

    expect(rejoin(runs)).toBe("Transparency matters.")
    expect(markedText(runs)).toBe("parency")
    expect(runs.flatMap(run => run.parts).filter(part => part.text === "Trans")[0].spoken).toBe(true)
    expect(runs.flatMap(run => run.parts).filter(part => part.text === "parency")[0].spoken).toBe(true)
    expect(runs.flatMap(run => run.parts).filter(part => part.text === "matters.")[0].spoken).toBe(false)
  })

  it("marks the first occurrence when the phrase repeats inside the sentence", () => {
    // Same choice indexOf has always made here, kept explicit so it is not rediscovered as a bug.
    const runs = markParts(whole("Really, really good."), "really")
    expect(rejoin(runs)).toBe("Really, really good.")
    expect(runs.map(run => run.parts.map(p => p.text).join(""))).toEqual(["Really, ", "really", " good."])
  })
})

describe("markSpans", () => {
  const sentence = "So like really obscure cases like this, for example, some cameras are just battery powered."

  it("marks every saved expression in the line and leaves the rest unmarked", () => {
    const runs = markSpans(whole(sentence), ["obscure cases", "battery powered"])
    expect(rejoin(runs)).toBe(sentence)
    expect(runs.map(run => run.marked)).toEqual([false, true, false, true, false])
    expect(runs.filter(run => run.marked).map(run => run.parts.map(part => part.text).join(""))).toEqual([
      "obscure cases",
      "battery powered",
    ])
  })

  it("draws overlapping or touching expressions as one mark, so the underline never breaks", () => {
    const runs = markSpans(whole(sentence), ["really obscure", "obscure cases"])
    expect(markedText(runs)).toBe("really obscure cases")
    expect(runs.filter(run => run.marked)).toHaveLength(1)
  })

  it("marks the whole word rather than the same letters inside a longer word", () => {
    const runs = markSpans(whole("Unlike before, like now."), ["like"])
    expect(runs.map(run => run.parts.map(part => part.text).join(""))).toEqual(["Unlike before, ", "like", " now."])
    expect(markParts(whole("Unlike before, like now."), "like").map(run => run.marked)).toEqual([false, true, false])
  })

  it("ignores an expression no longer in the line", () => {
    expect(markSpans(whole(sentence), ["not there"])).toEqual([{ marked: false, parts: whole(sentence) }])
  })

  it("cuts timed words at the expression's edges and keeps each piece's spoken state", () => {
    const parts = timedCaption(
      sentence,
      sentence.split(/\s+/).map((_, i) => i * 100),
      450,
    )
    expect(parts).not.toBeNull()
    const runs = markSpans(parts as CaptionPart[], ["cases like", "some"])
    expect(rejoin(runs)).toBe(sentence)
    expect(markedText(runs)).toBe("cases likesome")
    const marked = runs.filter(run => run.marked).flatMap(run => run.parts)
    expect(marked.find(part => part.text === "cases")?.spoken).toBe(true)
    expect(marked.find(part => part.text === "some")?.spoken).toBe(false)
  })
})
