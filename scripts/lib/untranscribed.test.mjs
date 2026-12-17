import assert from "node:assert/strict"
import { describe, it } from "node:test"

import { judgeStretches, servedCues, untranscribedStretches } from "./untranscribed.mjs"

const cue = (start, end) => ({ start, end, text: "x" })

describe("untranscribedStretches", () => {
  it("reports a gap between cues with no silence in it", () => {
    assert.deepEqual(untranscribedStretches([cue(0, 10), cue(30, 40)], []), [{ start: 10, end: 30, voiced: 20 }])
  })

  it("ignores a gap that is silent throughout", () => {
    assert.deepEqual(untranscribedStretches([cue(0, 10), cue(30, 40)], [[10, 30]]), [])
  })

  it("ignores a gap shorter than minGap however loud it is", () => {
    assert.deepEqual(untranscribedStretches([cue(0, 10), cue(11.9, 20)], []), [])
    assert.equal(untranscribedStretches([cue(0, 10), cue(11.9, 20)], [], { minGap: 1 }).length, 1)
  })

  it("subtracts the silence inside a gap and keeps it only above minVoiced", () => {
    assert.deepEqual(untranscribedStretches([cue(0, 10), cue(20, 30)], [[11, 19.5]]), [
      { start: 10, end: 20, voiced: 1.5 },
    ])
    assert.deepEqual(untranscribedStretches([cue(0, 10), cue(20, 30)], [[10.5, 19.5]]), [])
  })

  it("counts only the part of a silence range that falls inside the gap", () => {
    assert.deepEqual(
      untranscribedStretches(
        [cue(0, 10), cue(20, 30)],
        [
          [5, 12],
          [18, 25],
        ],
      ),
      [{ start: 10, end: 20, voiced: 6 }],
    )
  })

  it("skips cues that touch or overlap", () => {
    assert.deepEqual(untranscribedStretches([cue(0, 10), cue(10, 20), cue(19, 30)], []), [])
  })

  it("never looks before the first cue or after the last", () => {
    assert.deepEqual(untranscribedStretches([cue(30, 40)], []), [])
    assert.deepEqual(untranscribedStretches([], []), [])
  })
})

describe("servedCues", () => {
  const vtt = [
    "WEBVTT",
    "",
    "00:00:01.000 --> 00:00:04.000",
    " Before the ad.",
    "",
    "00:00:12.000 --> 00:00:14.000",
    " Inside the ad.",
    "",
    "00:00:30.000 --> 00:00:33.000",
    " After the ad.",
    "",
  ].join("\n")

  it("moves cues onto the served timeline and drops the ones an ad cut removed", () => {
    assert.deepEqual(servedCues(vtt, [[10, 20]]), [
      { start: 1, end: 4 },
      { start: 20, end: 23 },
    ])
  })

  it("leaves an episode with no cuts where it was", () => {
    assert.equal(servedCues(vtt).length, 3)
  })

  it("keeps a cue that runs into a cut, ending it on the seam", () => {
    assert.deepEqual(servedCues(vtt, [[3, 20]]), [
      { start: 1, end: 3 },
      { start: 13, end: 16 },
    ])
  })
})

describe("judgeStretches", () => {
  const stretch = { start: 10, end: 20, voiced: 8 }
  const rowStarts = [0, 5, 20, 30]
  const word = (start, end, text = "w") => ({ start, end, text })
  const covered = [true, true, true, true]
  const timed = words => ({ words, timelineMatches: true, insertions: [], covered })
  const judgeOne = (apple, extra = {}) => judgeStretches([stretch], { rowStarts, apple, ...extra })[0]

  it("says which line the stretch follows", () => {
    assert.equal(judgeOne(timed([])).afterLine, 1)
  })

  it("finds no speech when Apple has no word inside the stretch, and says where its words stop and start", () => {
    const judged = judgeOne(timed([word(8, 9.9), word(20.1, 21)]))
    assert.equal(judged.verdict, "no-speech")
    assert.equal(judged.by, "time")
    assert.deepEqual([judged.appleBefore, judged.appleAfter], [9.9, 20.1])
  })

  it("does not count a neighbouring line's word that only grazes the edge", () => {
    assert.equal(judgeOne(timed([word(9.8, 10.3), word(19.8, 20.4)])).verdict, "no-speech")
  })

  it("calls words inside the stretch mistimed when the captions are not missing them", () => {
    const judged = judgeOne(timed([word(12, 12.5, "And"), word(12.5, 13, "now")]))
    assert.equal(judged.verdict, "mistimed")
    assert.equal(judged.heard, "And now")
  })

  it("moves Apple's words through the ad cuts before comparing", () => {
    const cuts = [[0, 30]]
    assert.equal(judgeOne(timed([word(42, 43)]), { adCuts: cuts }).verdict, "mistimed")
    assert.equal(judgeOne(timed([word(15, 16)]), { adCuts: cuts }).verdict, "no-speech")
  })

  it("calls words missing when Apple has text between the two lines the captions do not", () => {
    const apple = { ...timed([word(12, 13)]), insertions: [{ after: 1, before: 2, heard: "I really like this." }] }
    const judged = judgeOne(apple)
    assert.equal(judged.verdict, "missing")
    assert.equal(judged.heard, "I really like this.")
    assert.equal(judged.reason, null)
  })

  it("ignores an insertion inside a line, or at another line", () => {
    const apple = {
      ...timed([]),
      insertions: [
        { after: 1, before: 1, heard: "the" },
        { after: 2, before: 3, heard: "elsewhere" },
      ],
    }
    assert.equal(judgeOne(apple).verdict, "no-speech")
  })

  it("falls back to Apple's text when its audio is a different delivery", () => {
    const text = insertions => ({ words: [word(12, 13)], timelineMatches: false, insertions, covered })
    assert.equal(judgeOne(text([])).verdict, "nothing-missing")
    const missing = judgeOne(text([{ after: 1, before: 2, heard: "A quote." }]))
    assert.equal(missing.verdict, "missing")
    assert.match(missing.reason, /different delivery/)
  })

  it("does not answer from text when Apple does not cover the lines either side", () => {
    const apple = { words: [], timelineMatches: false, insertions: [], covered: [true, false, true, true] }
    assert.equal(judgeOne(apple).verdict, "unknown")
  })

  it("passes the reason through when there is no Apple transcript", () => {
    const judged = judgeOne(null, { problem: "no transcript yet" })
    assert.equal(judged.verdict, "unknown")
    assert.equal(judged.reason, "no transcript yet")
  })
})
