import assert from "node:assert/strict"
import { describe, it } from "node:test"

import { groupIntoSentences, mergedWordTimes, planResplit } from "./resplit.mjs"
import { appleByRow, wordTimesFile } from "./word-times.mjs"

const row = (startTime, endTime, text) => ({ startTime, endTime, text })

describe("groupIntoSentences", () => {
  it("closes a group on sentence-ending punctuation", () => {
    const rows = [
      row("00:00:00.000", "00:00:02.000", "One thing, and"),
      row("00:00:02.000", "00:00:04.000", "another."),
      row("00:00:04.000", "00:00:05.000", "Done."),
    ]
    assert.deepEqual(
      groupIntoSentences(rows).map(g => g.map(r => r.text)),
      [["One thing, and", "another."], ["Done."]],
    )
  })

  it("does not close one on a period followed by a lowercase word", () => {
    const rows = [
      row("00:00:00.000", "00:00:02.000", "calling out the sins of the U.S."),
      row("00:00:02.000", "00:00:03.000", "government."),
      row("00:00:03.000", "00:00:04.000", "Next."),
    ]
    assert.deepEqual(
      groupIntoSentences(rows).map(g => g.length),
      [2, 1],
    )
  })

  it("keeps an unterminated tail as its own group", () => {
    const rows = [row("00:00:00.000", "00:00:01.000", "Done."), row("00:00:01.000", "00:00:02.000", "Then more")]
    assert.deepEqual(
      groupIntoSentences(rows).map(g => g.length),
      [1, 1],
    )
  })
})

describe("mergedWordTimes", () => {
  const group = [
    row("00:01:00.000", "00:01:02.500", "One thing, and"),
    row("00:01:02.500", "00:01:04.000", "another one."),
  ]

  it("shifts each piece by its start relative to the first", () => {
    assert.deepEqual(
      mergedWordTimes(group, [
        [0, 400, 1900],
        [0, 700],
      ]),
      [0, 400, 1900, 2500, 3200],
    )
  })

  it("gives up when any piece has no entry", () => {
    assert.equal(mergedWordTimes(group, [[0, 400, 1900], null]), null)
  })
})

describe("planResplit", () => {
  const rows = [
    row("00:00:00.000", "00:00:02.000", "First half, like,"),
    row("00:00:02.000", "00:00:03.000", "second half."),
    row("00:00:03.000", "00:00:04.000", "Alone."),
  ]
  const offsets = [[0, 300, 700], [0, 400], [0]]

  it("joins a sentence's lines into one, keeping its outer timestamps", () => {
    const { next } = planResplit(rows, offsets)
    assert.deepEqual(next, [
      row("00:00:00.000", "00:00:03.000", "First half, like, second half."),
      row("00:00:03.000", "00:00:04.000", "Alone."),
    ])
  })

  it("is a re-partition: the joined text is unchanged byte for byte", () => {
    const { next } = planResplit(rows, offsets)
    assert.equal(next.map(r => r.text).join(" "), rows.map(r => r.text).join(" "))
  })

  it("carries word times onto the merged line", () => {
    assert.deepEqual(planResplit(rows, offsets).offsets, [[0, 300, 700, 2000, 2400], [0]])
  })

  it("marks a merged line as timed from Apple when any of its pieces was", () => {
    assert.deepEqual(planResplit(rows, offsets, [false, true, false]).apple, [true, false])
    assert.deepEqual(planResplit(rows, offsets, [false, false, true]).apple, [false, true])
    assert.deepEqual(planResplit(rows, offsets).apple, [false, false])
  })

  it("keeps a repeated line's Apple mark through a merge that shifts its occurrence", () => {
    const yeah = [
      row("00:00:00.000", "00:00:01.000", "Yeah."),
      row("00:00:01.000", "00:00:02.000", "I said,"),
      row("00:00:02.000", "00:00:03.000", "Yeah."),
      row("00:00:03.000", "00:00:04.000", "Yeah."),
    ]
    const perRow = [[0], [0, 200], [0], [0]]
    const before = wordTimesFile(yeah, perRow, {}, [false, false, false, true])
    const result = planResplit(yeah, perRow, appleByRow(yeah, before))
    const after = wordTimesFile(result.next, result.offsets, before, result.apple)
    assert.deepEqual(after.apple, { "Yeah.": [1] })
    assert.deepEqual(appleByRow(result.next, after), [false, false, true])
  })

  it("leaves alone a sentence already on one line", () => {
    const { next, changes } = planResplit([rows[2]], [[0]])
    assert.deepEqual(next, [rows[2]])
    assert.equal(changes.length, 0)
  })

  it("keeps a group that would exceed the forced-break limits", () => {
    const long = [
      row("00:00:00.000", "00:00:30.000", "a ".repeat(200).trim()),
      row("00:00:30.000", "00:00:50.000", "end."),
    ]
    const { next, kept, changes } = planResplit(long)
    assert.deepEqual(next, long)
    assert.equal(kept.length, 1)
    assert.equal(changes.length, 0)
  })

  it("puts a merged line whose text appears twice into repeats", () => {
    const twice = [
      row("00:00:00.000", "00:00:01.000", "You know,"),
      row("00:00:01.000", "00:00:02.000", "right."),
      row("00:00:02.000", "00:00:03.000", "You know, right."),
    ]
    const result = planResplit(twice, [[0, 300], [0], [0, 200, 500]])
    assert.deepEqual(wordTimesFile(result.next, result.offsets, {}, result.apple), {
      words: {},
      repeats: {
        "You know, right.": [
          [0, 300, 1000],
          [0, 200, 500],
        ],
      },
    })
  })
})
