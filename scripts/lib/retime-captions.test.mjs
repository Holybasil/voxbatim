import assert from "node:assert/strict"
import { describe, it } from "node:test"

import { appleAgrees, appleCheck, largeMoves, retimeCaptions } from "./retime-captions.mjs"
import { secondsToTimestamp, timestampToSeconds } from "./vtt-to-sentences.mjs"

const line = (start, end, text) => ({ startTime: secondsToTimestamp(start), endTime: secondsToTimestamp(end), text })
const seconds = ts => timestampToSeconds(ts)

/** Three lines whose CSV boundaries sit ahead of the voice, as the shipped data does. */
const drifted = () => ({
  sentences: [line(0, 10, "One two three."), line(10, 20, "Four five six."), line(20, 30, "Seven eight nine.")],
  offsets: [
    [500, 1500, 2500],
    // Its last word is spoken 1.5s after the CSV says the line has ended — the shipped bug.
    [1000, 6000, 11500],
    [2000, 3000, 4000],
  ],
})

describe("retimeCaptions", () => {
  it("starts each line on its own first word", () => {
    const { sentences } = retimeCaptions(...Object.values(drifted()))

    assert.equal(seconds(sentences[0].startTime), 0.5)
    assert.equal(seconds(sentences[1].startTime), 11)
    assert.equal(seconds(sentences[2].startTime), 22)
  })

  it("ends each line where the next one starts, leaving no gap", () => {
    // A gap is what the caption list seeks across, and a real pause belongs to the line just
    // finished — so the earlier line simply stays current until the next one is spoken.
    const { sentences } = retimeCaptions(...Object.values(drifted()))

    for (let i = 0; i + 1 < sentences.length; i++)
      assert.equal(seconds(sentences[i].endTime), seconds(sentences[i + 1].startTime))
  })

  it("rebases the offsets onto the new starts", () => {
    const { offsets } = retimeCaptions(...Object.values(drifted()))

    assert.deepEqual(offsets[0], [0, 1000, 2000])
    assert.deepEqual(offsets[1], [0, 5000, 10500])
  })

  it("leaves every word able to light before its line stops being current", () => {
    /*
     * The invariant the shipped data broke: "of the crisis at hand," had offsets past its own line's
     * end, so the line stopped being current before those words were ever spoken and they stayed
     * dim for good. 1.2% of words on the pilot episode, 8% of lines.
     */
    const { sentences, offsets: perRow } = retimeCaptions(...Object.values(drifted()))

    for (const [i, sentence] of sentences.entries()) {
      const offsets = perRow[i]
      if (!offsets) continue
      const duration = (seconds(sentence.endTime) - seconds(sentence.startTime)) * 1000
      assert.ok(offsets.at(-1) <= duration, `${sentence.text}: last word at ${offsets.at(-1)}ms of ${duration}ms`)
    }
  })

  it("is idempotent — its own output retimes to itself", () => {
    // Every rebased line starts on its first word, so a second pass has nothing left to move. Same
    // property planEdgeTrim guarantees, and for the same reason: a script that shaves a little more
    // each run is worse than one that never ran.
    const first = retimeCaptions(...Object.values(drifted()))
    const second = retimeCaptions(first.sentences, first.offsets)

    assert.deepEqual(second.sentences, first.sentences)
    assert.deepEqual(second.offsets, first.offsets)
    assert.equal(second.moves.length, 0)
  })

  it("keeps an untimed line between its neighbours instead of dropping it", () => {
    // A sentence the alignment declined has no word times of its own, so it can only be placed by
    // the lines around it. It must still end up ordered and non-empty.
    const sentences = [line(0, 10, "One two three."), line(10, 20, "Untimed line."), line(20, 30, "Seven eight nine.")]
    const result = retimeCaptions(sentences, [[500, 1500, 2500], null, [2000, 3000, 4000]])

    const [a, b, c] = result.sentences
    assert.ok(seconds(b.startTime) >= seconds(a.startTime))
    assert.equal(seconds(b.endTime), seconds(c.startTime))
    assert.ok(seconds(b.endTime) > seconds(b.startTime), "an untimed line must not collapse to nothing")
  })

  it("moves a line earlier onto a first word timed before it", () => {
    const sentences = [line(0, 10, "One two three."), line(10, 20, "Four five six.")]
    const result = retimeCaptions(sentences, [
      [500, 1500, 2500],
      [-1500, 0, 1000],
    ])

    assert.equal(result.sentences[1].startTime, secondsToTimestamp(8.5))
    assert.deepEqual(result.offsets[1], [0, 1500, 2500])
  })

  it("pulls an untimed line back when the line after it moves earlier", () => {
    const sentences = [line(0, 5, "One two three."), line(5, 5.4, "Yeah."), line(5.4, 10, "Four five six.")]
    const [, yeah, next] = retimeCaptions(sentences, [[0, 500, 1000], null, [-2000, -1500, -1000]]).sentences

    assert.equal(seconds(next.startTime), 3.4)
    assert.equal(seconds(yeah.startTime), 3)
    assert.equal(seconds(yeah.endTime), 3.4)
  })

  it("never pulls an untimed line back over the previous line's last word", () => {
    const sentences = [line(0, 5, "One two three."), line(5, 5.4, "Yeah."), line(5.4, 10, "Four five six.")]
    const [, yeah, next] = retimeCaptions(sentences, [[0, 500, 3300], null, [-2000, -1500, -1000]]).sentences

    assert.equal(seconds(yeah.startTime), 3.5)
    assert.equal(seconds(next.startTime), 3.7)
  })

  it("keeps starts strictly increasing and every line non-empty", () => {
    const { sentences } = retimeCaptions(...Object.values(drifted()))

    for (const [i, s] of sentences.entries()) {
      assert.ok(seconds(s.endTime) > seconds(s.startTime), `line ${i} is empty`)
      if (i) assert.ok(seconds(s.startTime) > seconds(sentences[i - 1].startTime), `line ${i} starts too early`)
    }
  })

  it("lets the last line run past its final word", () => {
    // Nothing follows it, so there is no next start to end on — it needs a tail of its own or the
    // final word would light exactly as the line expires.
    const { sentences, offsets } = retimeCaptions(...Object.values(drifted()))
    const last = sentences.at(-1)

    assert.ok(seconds(last.endTime) > seconds(last.startTime) + offsets.at(-1).at(-1) / 1000)
  })

  it("reports what it moved", () => {
    const { moves } = retimeCaptions(...Object.values(drifted()))

    assert.equal(moves.length, 3)
    assert.equal(moves[0].deltaMs, 500)
    assert.equal(moves[1].deltaMs, 1000)
  })

  it("survives empty input", () => {
    const { sentences, moves } = retimeCaptions([], [])

    assert.deepEqual(sentences, [])
    assert.deepEqual(moves, [])
  })

  it("does not touch a transcript that has no word times at all", () => {
    const sentences = [line(0, 10, "One two three."), line(10, 20, "Four five six.")]
    const result = retimeCaptions(sentences, [null, null])

    assert.deepEqual(result.sentences, sentences)
    assert.equal(result.moves.length, 0)
  })

  it("places and checks each occurrence of a repeated line by its own times", () => {
    const sentences = [
      line(0, 2, "You know what I mean?"),
      line(2, 20, "Something else entirely."),
      line(20, 30, "You know what I mean?"),
    ]
    const result = retimeCaptions(sentences, [
      [100, 300, 500, 700, 900],
      [0, 500, 1000],
      [400, 1400, 2400, 3400, 4400],
    ])

    assert.equal(seconds(result.sentences[0].startTime), 0.1)
    assert.equal(seconds(result.sentences[2].startTime), 20.4)
    assert.deepEqual(result.offsets[0], [0, 200, 400, 600, 800])
    assert.deepEqual(result.offsets[2], [0, 1000, 2000, 3000, 4000])
    assert.deepEqual(result.warnings, [])
  })
})

describe("appleAgrees", () => {
  const words = list =>
    list.split(" ").map(pair => {
      const [text, at] = pair.split("@")
      return { text, start: Number(at), end: Number(at) + 0.2 }
    })

  it("allows a move when Apple starts the line at the new position", () => {
    const apple = words(
      "controllable.@338.7 You@339.4 can@339.5 the@340.7 theme,@340.8 and@341.2 so@341.3 you@341.4 can@341.5",
    )

    assert.equal(appleAgrees("And so you can switch to dark.", 341.24, apple), true)
  })

  it("allows a move across music when Apple's first words land close to the new start", () => {
    const apple = words("into@58.38 it.@58.60 First@65.84 question@66.00 we@66.24 have@66.36")

    assert.equal(appleAgrees("First question we have here.", 65.32, apple), true)
  })

  it("refuses a move when Apple starts the line somewhere else", () => {
    const apple = words("and@336.2 so@336.3 you@336.4 can@336.5 switch@336.6")

    assert.equal(appleAgrees("And so you can switch to dark.", 341.24, apple), false)
  })

  it("refuses a move when Apple does not have the line's opening words", () => {
    const apple = words("something@341.2 else@341.3 entirely@341.4")

    assert.equal(appleAgrees("And so you can switch to dark.", 341.24, apple), false)
  })

  it("matches a line shorter than the words it compares", () => {
    assert.equal(appleAgrees("Yeah.", 12.1, words("Yeah,@12.3 right.@12.6")), true)
  })
})

describe("largeMoves", () => {
  const move = (index, deltaMs, to, text) => ({ index, deltaMs, from: "00:00:00.000", to, text })
  const moves = [
    move(10, 2900, "00:01:05.320", "Small enough."),
    move(74, 5140, "00:05:41.240", "And so you can switch to dark."),
    move(90, -3200, "00:06:30.000", "Something else."),
  ]
  const apple = [
    { text: "and", start: 341.2, end: 341.3 },
    { text: "so", start: 341.3, end: 341.4 },
    { text: "you", start: 341.4, end: 341.5 },
  ]

  it("keeps only moves past three seconds, in either direction", () => {
    assert.deepEqual(
      largeMoves(moves, apple).map(m => m.index),
      [74, 90],
    )
  })

  it("says whether Apple starts each of those lines at its new position", () => {
    assert.deepEqual(
      largeMoves(moves, apple).map(m => m.apple),
      ["agrees", "disagrees"],
    )
  })

  it("says there was nothing to check against when there is no Apple transcript", () => {
    assert.deepEqual(
      largeMoves(moves, null).map(m => m.apple),
      ["none", "none"],
    )
  })
})

describe("appleCheck", () => {
  const apple = list =>
    list.split(" ").map(pair => {
      const [text, at] = pair.split("@")
      return { text, start: Number(at), end: Number(at) + 0.2 }
    })

  it("says how far Apple starts each line from where the captions start it", () => {
    const result = appleCheck(
      [line(10, 14, "And so you can switch."), line(14, 18, "Everything is controllable.")],
      apple("and@12.5 so@12.6 you@12.7 can@12.8 switch.@12.9 everything@14.3 is@14.6 controllable.@14.8"),
    )

    assert.deepEqual(result, {
      lines: 2,
      located: 2,
      medianMs: 2500,
      off: [{ line: 1, startTime: "00:00:10.000", deltaMs: 2500, text: "And so you can switch." }],
    })
  })

  it("leaves out a line whose opening words Apple has more than once nearby", () => {
    const result = appleCheck(
      [line(5, 7, "You know what.")],
      apple("you@5.1 know@5.2 what.@5.3 you@9.0 know@9.1 what.@9.2"),
    )

    assert.equal(result.located, 0)
  })

  it("leaves out a line too short to place, since one or two words recur everywhere", () => {
    const result = appleCheck([line(5, 6, "Yeah, right.")], apple("yeah,@5.1 right.@5.3"))

    assert.equal(result.located, 0)
  })

  it("leaves out a line Apple does not have", () => {
    const result = appleCheck([line(5, 8, "Words only whisper heard.")], apple("something@5.0 else@5.4 entirely.@5.8"))

    assert.equal(result.located, 0)
  })

  it("leaves out the lines it is told to skip, keeping the others' line numbers", () => {
    const result = appleCheck(
      [line(10, 14, "And so you can switch."), line(14, 18, "Everything is controllable.")],
      apple("and@12.5 so@12.6 you@12.7 can@12.8 switch.@12.9 everything@14.3 is@14.6 controllable.@14.8"),
      { skip: [true, false] },
    )

    assert.equal(result.located, 1)
    assert.deepEqual(result.off, [])
    assert.equal(result.medianMs, 300)
  })

  it("does not look further away than one whisper cue lasts", () => {
    const result = appleCheck([line(5, 8, "Far away words.")], apple("far@40.0 away@40.3 words.@40.6"))

    assert.equal(result.located, 0)
  })
})
