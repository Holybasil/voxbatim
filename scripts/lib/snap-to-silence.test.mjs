import assert from "node:assert/strict"
import { describe, it } from "node:test"

import { mergeSilence } from "./silence.mjs"
import { snapToSilence, switchPointDrift } from "./snap-to-silence.mjs"
import { secondsToTimestamp } from "./vtt-to-sentences.mjs"

/** Sentences from plain seconds, contiguous unless a gap is given. */
const lines = spans =>
  spans.map(([start, end], i) => ({
    startTime: secondsToTimestamp(start),
    endTime: secondsToTimestamp(end),
    text: `line ${i + 1}`,
  }))

const ends = result => result.sentences.map(s => s.endTime)

describe("snapToSilence", () => {
  it("moves a switch point to the end of a nearby silence", () => {
    const { sentences, moves } = snapToSilence(
      lines([
        [0, 10],
        [10, 20],
      ]),
      [[9, 11]],
    )

    assert.equal(moves.length, 1)
    assert.equal(sentences[0].endTime, secondsToTimestamp(11))
    assert.equal(sentences[1].startTime, secondsToTimestamp(11))
  })

  it("moves both sides together so no new gap appears", () => {
    const { sentences } = snapToSilence(
      lines([
        [0, 10],
        [10, 20],
        [20, 30],
      ]),
      [
        [9, 11],
        [19, 21],
      ],
    )

    for (let i = 0; i + 1 < sentences.length; i++)
      assert.equal(sentences[i].endTime, sentences[i + 1].startTime, `gap opened after line ${i + 1}`)
  })

  it("leaves a switch point alone when no silence reaches it", () => {
    const { sentences, moves } = snapToSilence(
      lines([
        [0, 10],
        [10, 20],
      ]),
      [[30, 32]],
    )

    assert.deepEqual(moves, [])
    assert.deepEqual(ends({ sentences }), [secondsToTimestamp(10), secondsToTimestamp(20)])
  })

  it("picks the silence whose end is nearest the switch point", () => {
    const { sentences } = snapToSilence(
      lines([
        [0, 10],
        [10, 20],
      ]),
      [
        [8, 8.5],
        [10.4, 10.6],
      ],
    )

    assert.equal(sentences[0].endTime, secondsToTimestamp(10.6))
  })

  it("refuses a move that would cross a neighbour", () => {
    // The silence ends past line 2's own end, so honouring it would reorder the lines.
    const { moves } = snapToSilence(
      lines([
        [0, 10],
        [10, 11],
      ]),
      [[9.5, 12]],
    )

    assert.deepEqual(moves, [])
  })

  it("refuses a move that would collapse the next line", () => {
    /*
     * Measured on a second pass over on-point-on-brand: with no detectable pause between lines 2
     * and 3, the switch point reached 3.4s forward to the silence after line 3, which would have
     * left line 3 running 0.028s. The shortest genuine caption in the library is 0.257s.
     */
    const { moves } = snapToSilence(
      lines([
        [7.74, 13.397],
        [13.397, 16.826],
        [16.826, 19.221],
      ]),
      [[14.571, 16.798]],
    )

    assert.deepEqual(moves, [])
  })

  it("ignores sub-frame moves so a second run is a no-op", () => {
    // Re-encoding shifts silence edges by about an mp3 frame (~26ms); that is noise, not a fix.
    const { moves } = snapToSilence(
      lines([
        [0, 7.74],
        [7.74, 13.397],
      ]),
      [[7.061, 7.712]],
    )

    assert.deepEqual(moves, [])
  })

  it("does not touch an existing gap between two lines", () => {
    // Sub-second seams are normal in the shipped data; only a shared instant is a switch point.
    const { moves } = snapToSilence(
      lines([
        [0, 10],
        [10.6, 20],
      ]),
      [[9, 11]],
    )

    assert.deepEqual(moves, [])
  })

  it("honours the range filter", () => {
    const { moves } = snapToSilence(
      lines([
        [0, 10],
        [10, 20],
        [20, 30],
      ]),
      [
        [9, 11],
        [19, 21],
      ],
      { range: [0, 15] },
    )

    assert.equal(moves.length, 1)
    assert.equal(moves[0].index, 0)
  })

  it("regression: a station sting inside one cue no longer splits the caption early", () => {
    /*
     * on-point-on-brand, first two sentences. vtt-to-sentences had a single 0–17s cue holding both,
     * and split it by character count (89 of 191) at 8.057s — inside 2.1s of music. Sentence 1 runs
     * 3.903–9.264, the sting 9.264–11.343 (itself two detected silences either side of a 0.85s
     * musical hit), sentence 2 starts 11.343.
     */
    const silence = mergeSilence([
      [0.235, 3.903],
      [9.264, 9.817],
      [10.664, 11.343],
    ])
    const { sentences, moves } = snapToSilence(
      lines([
        [0, 8.057],
        [8.057, 17],
      ]),
      silence,
    )

    assert.equal(moves.length, 1)
    assert.equal(sentences[0].endTime, "00:00:11.343")
    assert.equal(sentences[1].startTime, "00:00:11.343")
  })

  it("regression: without merging, the same case snaps to the sting's leading edge", () => {
    // Guards the reason mergeSilence exists — 9.817 is where the music starts, not where speech resumes.
    const { sentences } = snapToSilence(
      lines([
        [0, 8.057],
        [8.057, 17],
      ]),
      [
        [0.235, 3.903],
        [9.264, 9.817],
        [10.664, 11.343],
      ],
    )

    assert.equal(sentences[0].endTime, "00:00:09.817")
  })
})

describe("switchPointDrift", () => {
  it("reports zero distance for a point inside a silence", () => {
    const drift = switchPointDrift(
      lines([
        [0, 10],
        [10, 20],
      ]),
      [[9, 11]],
    )

    assert.equal(drift.length, 1)
    assert.equal(drift[0].distance, 0)
  })

  it("measures the distance to the nearest silence edge", () => {
    const drift = switchPointDrift(
      lines([
        [0, 10],
        [10, 20],
      ]),
      [[13, 14]],
    )

    assert.equal(drift[0].distance, 3)
  })

  it("skips lines separated by a gap", () => {
    const drift = switchPointDrift(
      lines([
        [0, 10],
        [10.6, 20],
      ]),
      [[9, 11]],
    )

    assert.deepEqual(drift, [])
  })
})
