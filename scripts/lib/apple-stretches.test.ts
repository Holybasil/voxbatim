import assert from "node:assert/strict"
import { describe, it } from "node:test"

import { stretchesOf, wordsByStretch } from "./apple-stretches.ts"
import { appleOnOurClock } from "./apple-transcript.ts"
import { secondsToTimestamp } from "./vtt-to-sentences.ts"

const LINES = 20
const DURATION = 200
const anywhere = () => true
const textOf = (i: number) => `topic ${i} opens with some words of number${i}`
const opensAt = (i: number) => 10 * i + 2
const rows = Array.from({ length: LINES }, (_, i) => ({
  startTime: secondsToTimestamp(opensAt(i)),
  endTime: secondsToTimestamp(i + 1 < LINES ? opensAt(i + 1) : DURATION - 2),
  text: textOf(i),
}))
const perRow = rows.map(() => null)

const say = (text: string, at: number) =>
  text.split(" ").map((word, k) => ({ start: at + k * 0.3, end: at + k * 0.3 + 0.25, text: word }))
const heard = (offsetOf: (line: number) => number, ad: { afterLine: number; text: string } | null = null) =>
  rows.flatMap((r, i) => [
    ...say(r.text, opensAt(i) + offsetOf(i)),
    ...(ad?.afterLine === i ? say(ad.text, opensAt(i) + offsetOf(i) + 5) : []),
  ])
const appleOf = (duration: number | null, words: ReturnType<typeof heard>) => ({
  duration,
  sentences: [{ start: 0, end: 0, speaker: null, words, text: "" }],
})
const assertOnOurClock = (words: ReturnType<typeof heard>) => {
  assert.equal(words.length, LINES * 8)
  words.forEach((w, k) => {
    const expected = opensAt(Math.floor(k / 8)) + (k % 8) * 0.3
    assert.ok(Math.abs(w.start - expected) < 0.01, `${w.text} at ${w.start}, expected ${expected}`)
  })
}

describe("stretchesOf", () => {
  const anchors = (offsets: number[]) => offsets.map((offset, i) => ({ line: i, word: i * 9, offset }))

  it("finds the line where the difference jumps", () => {
    const found = stretchesOf(anchors([...Array(10).fill(2.9), ...Array(10).fill(4.2)]), anywhere)
    assert.deepEqual(
      found.map(s => [s.first.line, s.last.line, s.offset]),
      [
        [0, 9, 2.9],
        [10, 19, 4.2],
      ],
    )
  })

  it("does not give a few wrong matches a stretch of their own", () => {
    const offsets = Array(20).fill(3)
    offsets[7] = 640
    offsets[8] = -90
    assert.deepEqual(
      stretchesOf(anchors(offsets), anywhere).map(s => s.offset),
      [3],
    )
  })

  it("has none without a match", () => assert.deepEqual(stretchesOf([], anywhere), []))
})

describe("wordsByStretch", () => {
  it("leaves out an ad only Apple's copy carries", () => {
    const words = heard(i => (i > 9 ? 30 : 0), {
      afterLine: 9,
      text: "This episode is brought to you by our friends ".repeat(5).trim(),
    })
    assertOnOurClock(wordsByStretch(rows, perRow, words, { duration: DURATION }).words)
  })

  it("is not pulled early by opening words whisper starts too soon", () => {
    const early = rows.map((r, i) => ({ ...r, startTime: secondsToTimestamp(opensAt(i) - 0.4) }))
    const timed = rows.map(() => [0, 700, 1000, 1300, 1600, 1900, 2200, 2500])
    assertOnOurClock(
      wordsByStretch(
        early,
        timed,
        heard(() => 3),
        { duration: DURATION },
      ).words,
    )
  })

  it("keeps a short line that sits between two stretches", () => {
    const short = rows.with(10, { ...rows[10], text: "Really good advice." })
    const words = short.flatMap((r, i) => say(r.text, opensAt(i) + (i > 10 ? 4.2 : 2.9)))
    const placed = wordsByStretch(short, perRow, words, { duration: DURATION, adCuts: [[102, 110]] }).words
    const kept = placed.filter(w => w.start > 101 && w.start < 104)
    assert.deepEqual(
      kept.map(w => w.text),
      ["Really", "good", "advice."],
    )
    assert.ok(Math.abs(kept[0].start - 102) < 0.01)
  })

  it("does not follow captions that are off by themselves", () => {
    const off = rows.map((r, i) => (i < 8 || i > 13 ? r : { ...r, startTime: secondsToTimestamp(opensAt(i) + 5) }))
    assertOnOurClock(
      wordsByStretch(
        off,
        perRow,
        heard(() => 3),
        { duration: DURATION },
      ).words,
    )
  })
})

describe("appleOnOurClock", () => {
  const meta = { durationSeconds: DURATION, sourceDurationSeconds: 260, adCuts: [[0, 60]] as [number, number][] }

  it("reads Apple's times through the ad cuts when it heard the delivered audio", () => {
    const { problem, words } = appleOnOurClock(
      appleOf(
        260,
        heard(() => 60),
      ),
      meta,
      { rows, perRow },
    )
    assert.equal(problem, null)
    assertOnOurClock(words)
  })

  it("moves the times when Apple heard the ad-free audio, though the lengths agree", () => {
    const { problem, words } = appleOnOurClock(
      appleOf(
        DURATION,
        heard(() => -0.66),
      ),
      meta,
      { rows, perRow },
    )
    assert.equal(problem, null)
    assertOnOurClock(words)
  })

  it("moves each side of a jump by its own difference", () => {
    const { problem, words } = appleOnOurClock(
      appleOf(
        204,
        heard(i => (i > 9 ? 4.2 : 2.9)),
      ),
      { durationSeconds: DURATION, sourceDurationSeconds: 260, adCuts: [[102, 162]] },
      { rows, perRow },
    )
    assert.equal(problem, null)
    assertOnOurClock(words)
  })

  it("refuses the episode when Apple's audio gains five silent seconds away from our cuts", () => {
    const words = heard(i => (i > 14 ? 5 : 0))
    const { problem } = appleOnOurClock(appleOf(205, words), meta, { rows, perRow })
    assert.match(
      problem!,
      /not the same delivery; aligned stretch by stretch, the lines from 1\d on still do not match/,
    )
  })

  it("keeps the last words when Apple spells the closing word another way", () => {
    const words = heard(() => 3)
    words[words.length - 1].text = "nineteen"
    const { problem, words: placed } = appleOnOurClock(appleOf(204, words), meta, { rows, perRow })
    assert.equal(problem, null)
    assertOnOurClock(placed)
  })

  it("keeps the reason when the words are another episode's", () => {
    const other = rows.flatMap((_, i) => say(`nothing here was ever said in ours ${i}`, opensAt(i)))
    const { problem } = appleOnOurClock(appleOf(204, other), meta, { rows, perRow })
    assert.match(problem!, /204s.*260s.*not the same delivery/)
  })
})
