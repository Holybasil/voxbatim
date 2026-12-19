import assert from "node:assert/strict"
import { describe, it } from "node:test"

import { appleByRow, offsetsByRow, withWords, wordTimesFile } from "./word-times.ts"

const rows = ["Yeah.", "A line of its own.", "Yeah.", "Right.", "Yeah.", "Right."].map(text => ({
  startTime: "00:00:00.000",
  endTime: "00:00:01.000",
  text,
}))
const none = rows.map(() => false)

describe("offsetsByRow", () => {
  it("gives each occurrence of a repeated line its own entry, in file order", () => {
    const file = {
      words: { "A line of its own.": [0, 100, 200, 300, 400] },
      repeats: { "Yeah.": [[10], null, [30]], "Right.": [[40], [50]] },
    }
    assert.deepEqual(offsetsByRow(rows, file), [[10], [0, 100, 200, 300, 400], null, [40], [30], [50]])
  })

  it("gives nothing to any occurrence when the count disagrees with the captions", () => {
    const file = { words: {}, repeats: { "Yeah.": [[10], [20]] } }
    assert.deepEqual(offsetsByRow(rows, file), [null, null, null, null, null, null])
  })

  it("never lets one words entry stand for a line said more than once", () => {
    assert.deepEqual(offsetsByRow(rows, { words: { "Yeah.": [0] } }), [null, null, null, null, null, null])
  })

  it("is all null without a file", () => {
    assert.deepEqual(offsetsByRow(rows.slice(0, 2), null), [null, null])
  })
})

describe("wordTimesFile", () => {
  it("puts lines said once in words and repeated lines in repeats", () => {
    const perRow = [[10], [0, 100, 200, 300, 400], null, null, [30], null]
    assert.deepEqual(wordTimesFile(rows, perRow, { whisperModel: "large", dtwPreset: "large.v3.turbo" }, none), {
      whisperModel: "large",
      dtwPreset: "large.v3.turbo",
      words: { "A line of its own.": [0, 100, 200, 300, 400] },
      repeats: { "Yeah.": [[10], null, [30]] },
    })
  })

  it("leaves out repeats when no repeated line has times, replacing what the old file had", () => {
    const perRow = [null, [0, 100, 200, 300, 400], null, null, null, null]
    const old = { whisperModel: "large", words: { stale: [0] }, repeats: { stale: [[0], [1]] } }
    assert.deepEqual(wordTimesFile(rows, perRow, old, none), {
      whisperModel: "large",
      words: { "A line of its own.": [0, 100, 200, 300, 400] },
    })
  })

  it("round-trips through offsetsByRow", () => {
    const perRow = [[10], [0, 100, 200, 300, 400], null, [40], [30], [50]]
    assert.deepEqual(offsetsByRow(rows, wordTimesFile(rows, perRow, {}, none)), perRow)
  })

  it("marks lines timed from Apple, a line said once by true and a repeated one by occurrence", () => {
    const perRow = [[10], [0, 100, 200, 300, 400], null, [40], [30], [50]]
    const fromApple = [false, true, false, false, true, false]
    const file = wordTimesFile(rows, perRow, { whisperModel: "large" }, fromApple)

    assert.deepEqual(file.apple, { "A line of its own.": true, "Yeah.": [2] })
    assert.deepEqual(appleByRow(rows, file), fromApple)
  })

  it("never marks a line that has no times", () => {
    const perRow = [null, [0, 100, 200, 300, 400], null, null, null, null]
    const file = wordTimesFile(rows, perRow, {}, [true, false, false, false, false, false])

    assert.equal(file.apple, undefined)
  })

  it("keeps the old file's marks when it is only rewriting times", () => {
    const perRow = [[10], [0, 100, 200, 300, 400], null, [40], [30], [50]]
    const old = wordTimesFile(rows, perRow, {}, [false, true, false, false, false, false])
    const moved = wordTimesFile(
      rows,
      [[20], [5, 100, 200, 300, 400], null, [40], [30], [50]],
      old,
      appleByRow(rows, old),
    )

    assert.deepEqual(moved.apple, { "A line of its own.": true })
  })

  it("drops the old file's marks unless they are passed on", () => {
    const perRow = [[10], [0, 100, 200, 300, 400], null, [40], [30], [50]]
    const old = wordTimesFile(rows, perRow, {}, [false, true, false, false, false, false])
    assert.equal(wordTimesFile(rows, perRow, old, none).apple, undefined)
  })

  it("refuses to guess the marks", () => {
    assert.throws(
      () =>
        wordTimesFile(
          rows,
          none.map(() => null),
          {},
          undefined as never,
        ),
      /one Apple mark per row/,
    )
    assert.throws(
      () =>
        wordTimesFile(
          rows,
          none.map(() => null),
          {},
          [false],
        ),
      /one Apple mark per row/,
    )
  })
})

describe("appleByRow", () => {
  it("is all false for a file with no marks", () => {
    assert.deepEqual(appleByRow(rows.slice(0, 2), { words: { "A line of its own.": [0, 1, 2, 3, 4] } }), [false, false])
  })

  it("ignores a mark on a line whose times are gone", () => {
    const file = { words: {}, apple: { "A line of its own.": true } }
    assert.deepEqual(appleByRow(rows.slice(0, 2), file), [false, false])
  })
})

describe("withWords", () => {
  it("replaces words and the marks, keeping the rest of the file", () => {
    const file = { whisperModel: "large", words: { a: [0] }, repeats: { "Yeah.": [[0], null] }, apple: { a: true } }
    assert.deepEqual(withWords(file, { b: [0] }, { b: true }), {
      whisperModel: "large",
      words: { b: [0] },
      repeats: { "Yeah.": [[0], null] },
      apple: { b: true },
    })
  })

  it("drops the marks field when no mark is left", () => {
    assert.deepEqual(withWords({ words: { a: [0] }, apple: { a: true } }, {}, {}), { words: {} })
  })
})
