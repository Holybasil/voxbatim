import { describe, expect, it } from "vitest"

import { type CaptionPart, isWordTimings, offsetsByRow, spokenWordCount, timedCaption } from "./caption-words"

const rejoin = (parts: CaptionPart[]) => parts.map(p => p.text).join("")

describe("timedCaption", () => {
  const text = "Empathy and transparency matter."
  const offsets = [0, 400, 900, 1600]

  it("returns null when the sentence has no timings", () => {
    expect(timedCaption(text, undefined, 0)).toBeNull()
  })

  it("returns null for a sentence the alignment declined, which has no entry in the file", () => {
    const [declined] = offsetsByRow({ words: { "Another line.": [0, 300] } }, [{ text }])
    expect(timedCaption(text, declined, 5000)).toBeNull()
  })

  it("returns null when the timings do not cover every word", () => {
    // The one runtime guard. Offsets are zipped onto words positionally, so a wrong length would
    // silently light the wrong words rather than fail — the row falls back to one plain span.
    expect(timedCaption(text, [0, 400], 5000)).toBeNull()
    expect(timedCaption(text, [0, 400, 900, 1600, 2000], 5000)).toBeNull()
  })

  it("reproduces the sentence exactly when the parts are rejoined", () => {
    /*
     * The rendered characters — spaces included — have to stay byte-identical to index.csv, so
     * what a reader copies out of a caption is the caption as written.
     */
    for (const sentence of [text, "So  —  two   spaces.", " leading and trailing ", "One"]) {
      const words = sentence.split(/\s+/).filter(Boolean)
      const parts = timedCaption(
        sentence,
        words.map((_, i) => i * 100),
        0,
      )
      expect(parts).not.toBeNull()
      expect(rejoin(parts as CaptionPart[])).toBe(sentence)
    }
  })

  it("marks whitespace as neither spoken nor unspoken", () => {
    const parts = timedCaption(text, offsets, 10_000) as CaptionPart[]
    const gaps = parts.filter(p => p.spoken === null)

    expect(gaps).toHaveLength(3)
    expect(gaps.every(p => p.text.trim() === "")).toBe(true)
  })

  it("lights a word once the playhead reaches its offset", () => {
    const spoken = (elapsed: number) =>
      (timedCaption(text, offsets, elapsed) as CaptionPart[]).filter(p => p.spoken === true).length

    expect(spoken(-50)).toBe(0)
    expect(spoken(0)).toBe(1) // inclusive: a word lights at its own offset, not after it
    expect(spoken(399)).toBe(1)
    expect(spoken(400)).toBe(2)
    expect(spoken(899)).toBe(2)
    expect(spoken(1599)).toBe(3)
    expect(spoken(1600)).toBe(4)
    expect(spoken(99_000)).toBe(4)
  })

  it("lights nothing while the line is current but its first word has not started", () => {
    // Measured on the pilot episode: a line waits a median 470ms for its first word, because
    // index.csv's start times are interpolated onto the seam ahead of the voice.
    const parts = timedCaption(text, [470, 900, 1400, 2100], 200) as CaptionPart[]

    expect(parts.filter(p => p.spoken === true)).toHaveLength(0)
    expect(parts.filter(p => p.spoken === false)).toHaveLength(4)
  })

  it("lights words that share an offset together", () => {
    // Unmatched words inherit the previous offset, so ties are normal rather than exceptional.
    const parts = timedCaption(text, [0, 400, 400, 400], 400) as CaptionPart[]

    expect(parts.filter(p => p.spoken === true)).toHaveLength(4)
  })
})

describe("spokenWordCount", () => {
  // The frame loop re-renders only when this number moves, so it is what keeps a 60Hz clock from
  // becoming 60 renders a second — and it is the same function the render uses, so the two cannot
  // disagree about where the boundary is.
  const offsets = [0, 400, 900, 1600]

  it("counts the words that have started", () => {
    expect(spokenWordCount(offsets, -1)).toBe(0)
    expect(spokenWordCount(offsets, 0)).toBe(1)
    expect(spokenWordCount(offsets, 899)).toBe(2)
    expect(spokenWordCount(offsets, 1600)).toBe(4)
    expect(spokenWordCount(offsets, 60_000)).toBe(4)
  })

  it("counts words sharing an offset as one step", () => {
    expect(spokenWordCount([0, 400, 400, 400], 399)).toBe(1)
    expect(spokenWordCount([0, 400, 400, 400], 400)).toBe(4)
  })

  it("handles an empty sentence", () => {
    expect(spokenWordCount([], 5000)).toBe(0)
  })
})

describe("isWordTimings", () => {
  it("accepts the shape scripts/words.mjs writes", () => {
    expect(isWordTimings({ whisperModel: "large v3", words: { "A line.": [0, 200] } })).toBe(true)
    expect(isWordTimings({ words: {} })).toBe(true)
    expect(isWordTimings({ words: {}, repeats: { "Yeah.": [[0], null, [0]] } })).toBe(true)
  })

  it("rejects anything else rather than throwing", () => {
    // Nothing on the reading path may throw over a malformed file — captions must survive it.
    expect(isWordTimings(null)).toBe(false)
    expect(isWordTimings({})).toBe(false)
    expect(isWordTimings({ words: [] })).toBe(false)
    expect(isWordTimings({ words: { "A line.": "nope" } })).toBe(false)
    expect(isWordTimings({ words: { "A line.": [0, "x"] } })).toBe(false)
    expect(isWordTimings({ words: {}, repeats: [] })).toBe(false)
    expect(isWordTimings({ words: {}, repeats: { "Yeah.": [0, 0] } })).toBe(false)
    expect(isWordTimings({ words: {}, repeats: { "Yeah.": [["0"]] } })).toBe(false)
  })
})

describe("offsetsByRow", () => {
  const rows = ["Yeah.", "A line.", "Yeah.", "Right.", "Yeah."].map(text => ({ text }))

  it("gives each occurrence of a repeated line its own entry, in file order", () => {
    const timings = { words: { "A line.": [0, 200] }, repeats: { "Yeah.": [[10], null, [30]] } }
    expect(offsetsByRow(timings, rows)).toEqual([[10], [0, 200], null, null, [30]])
  })

  it("gives nothing to any occurrence when the count disagrees with the captions", () => {
    expect(offsetsByRow({ words: {}, repeats: { "Yeah.": [[10], [20]] } }, rows)).toEqual([
      null,
      null,
      null,
      null,
      null,
    ])
  })

  it("never lets one words entry stand for a line said more than once", () => {
    expect(offsetsByRow({ words: { "Yeah.": [0] } }, rows)).toEqual([null, null, null, null, null])
  })

  it("is all null before the file arrives", () => {
    expect(offsetsByRow(null, rows.slice(0, 2))).toEqual([null, null])
  })
})
