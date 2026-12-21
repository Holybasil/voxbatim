import assert from "node:assert/strict"
import { describe, it } from "node:test"

import { DEFAULTS, alignWords } from "./align-words.ts"
import { secondsToTimestamp } from "./vtt-to-sentences.ts"

const sentence = (start, end, text) => ({
  startTime: secondsToTimestamp(start),
  endTime: secondsToTimestamp(end),
  text,
})

/** Whisper words at a fixed cadence, which makes every expected offset a round number. */
const words = (texts, start, step = 0.5) => texts.map((text, i) => ({ text, start: start + i * step }))

/** Ten identical sentences, so one rejection is exactly 10% of the episode. */
const tenSentences = () => Array.from({ length: 10 }, (_, n) => sentence(n * 10, n * 10 + 2, `Line number ${n} here.`))
const tenSentencesWords = () =>
  Array.from({ length: 10 }, (_, n) => words(["Line", "number", `${n}`, "here."], n * 10)).flat()

describe("alignWords", () => {
  it("maps every word when the two transcripts agree", () => {
    const sentences = [sentence(0, 2, "Empathy and transparency matter."), sentence(2, 4, "So does listening well.")]
    const result = alignWords(sentences, [
      ...words(["Empathy", "and", "transparency", "matter."], 0),
      ...words(["So", "does", "listening", "well."], 2),
    ])

    assert.equal(result.ok, true)
    assert.deepEqual(result.offsets[0], [0, 500, 1000, 1500])
    assert.deepEqual(result.offsets[1], [0, 500, 1000, 1500])
  })

  it("offsets are milliseconds from the sentence's own start, not absolute", () => {
    // The whole point of the relative encoding: an edge trim shifts every CSV timestamp by a
    // constant, and offsets that travel with their sentence survive it.
    const sentences = [sentence(600, 602, "Late in the episode.")]
    const result = alignWords(sentences, words(["Late", "in", "the", "episode."], 600))

    assert.deepEqual(result.offsets[0], [0, 500, 1000, 1500])
  })

  it("ignores punctuation and casing differences", () => {
    // Measured: -nfa changes punctuation and at least one sentence boundary. Normalised, the two
    // runs are 1.3% apart — which is why matching happens on lowercase alphanumerics.
    const sentences = [sentence(0, 2, "It was limited. But we shipped it.")]
    const result = alignWords(sentences, words(["it", "was", "LIMITED,", "but", "we", "shipped", "it!"], 0))

    assert.equal(result.ok, true)
    assert.deepEqual(result.offsets[0], [0, 500, 1000, 1500, 2000, 2500, 3000])
  })

  it("re-syncs across a substituted word", () => {
    const sentences = [sentence(0, 4, "We tried the chatgpt approach and it worked out fine.")]
    const result = alignWords(
      sentences,
      words(["We", "tried", "the", "chat", "gpt", "approach", "and", "it", "worked", "out", "fine."], 0),
    )

    assert.equal(result.ok, true)
    const offsets = result.offsets[0]!
    assert.equal(offsets.length, 10)
    // "approach" is the first token after the divergence and must land on the whisper word for it
    assert.equal(offsets[4], 2500)
  })

  it("re-syncs across an inserted word", () => {
    const sentences = [sentence(0, 4, "The hard part is the evaluation of the model.")]
    const result = alignWords(
      sentences,
      words(["The", "hard", "part", "is", "really", "the", "evaluation", "of", "the", "model."], 0),
    )

    assert.equal(result.ok, true)
    const offsets = result.offsets[0]!
    assert.equal(offsets.length, 9)
    assert.equal(offsets[4], 2500) // "the", after whisper's inserted "really"
  })

  it("re-syncs across a deleted word", () => {
    const sentences = [sentence(0, 4, "The hard part is really the evaluation of the model.")]
    const result = alignWords(
      sentences,
      words(["The", "hard", "part", "is", "the", "evaluation", "of", "the", "model."], 0),
    )

    assert.equal(result.ok, true)
    const offsets = result.offsets[0]!
    assert.equal(offsets.length, 10)
    // "really" has no word of its own, so it inherits — and the sequence stays non-decreasing
    assert.ok(offsets.every((v, i) => i === 0 || v >= offsets[i - 1]))
  })

  it("gives every token an offset, including ones that normalise to nothing", () => {
    const sentences = [sentence(0, 2, "So — and this matters — we listened.")]
    const result = alignWords(sentences, words(["So", "and", "this", "matters", "we", "listened."], 0))

    const offsets = result.offsets[0]!
    assert.equal(offsets.length, 8)
    assert.ok(offsets.every(v => Number.isInteger(v) && v >= 0))
    assert.ok(offsets.every((v, i) => i === 0 || v >= offsets[i - 1]))
  })

  it("does not let fillers the word pass left out break the re-sync", () => {
    const sentences = [
      sentence(0, 3, "I like to describe things."),
      sentence(3, 12, "Um, and then, um, here is, um, where it loses the seeker side."),
    ]
    const result = alignWords(sentences, [
      ...words(["I", "like", "to", "describe", "things.", "Uh,"], 0),
      ...words(["And", "then", "here", "is", "where", "it", "loses", "the", "seeker", "side."], 4),
    ])

    assert.equal(result.ok, true)
    assert.deepEqual(result.offsets[1], [0, 1000, 1500, 1500, 2000, 2500, 2500, 3000, 3500, 4000, 4500, 5000, 5500])
  })

  it("re-syncs past a misheard word when only fillers sit between the words that agree", () => {
    const result = alignWords(
      [sentence(0, 10, "We shipped the widget, um, last, uh, Tuesday, um, morning, to everyone.")],
      words(["We", "shipped", "the", "gadget", "last", "Tuesday", "morning,", "to", "everyone."], 0),
    )

    assert.equal(result.ok, true)
    assert.deepEqual(result.offsets[0], [0, 500, 1000, 1000, 1000, 2000, 2000, 2500, 2500, 3000, 3500, 4000])
  })

  it("still matches a filler both transcripts have", () => {
    const sentences = [sentence(0, 4, "So, um, we shipped it.")]
    const result = alignWords(sentences, words(["So,", "um,", "we", "shipped", "it."], 0))

    assert.deepEqual(result.offsets[0], [0, 500, 1000, 1500, 2000])
  })

  const opening = (lineB, source) =>
    alignWords(
      [sentence(0, 2, "Alpha beta gamma."), sentence(4, 6, lineB)],
      [...words(["Alpha", "beta", "gamma."], 0), ...source],
    )

  it("opens a line before its own start when the line before ends just ahead of it", () => {
    const result = opening("Delta epsilon zeta.", words(["Delta", "epsilon", "zeta."], 2.5))

    assert.deepEqual(result.offsets[1], [-1500, -1000, -500])
    assert.deepEqual(result.heads, [{ index: 1, rawMs: -1500, trusted: true, prevMatched: true }])
  })

  it("holds the opening at 0 when the line before went unmatched", () => {
    const result = alignWords(
      [sentence(0, 2, "Alpha beta gamma."), sentence(4, 6, "Delta epsilon zeta.")],
      words(["Delta", "epsilon", "zeta."], 2.5),
    )

    assert.deepEqual(result.offsets[1], [0, 0, 0])
    assert.equal(result.heads[0].prevMatched, false)
    assert.equal(result.heads[0].trusted, false)
  })

  it("holds the opening at 0 when it is only as early as a first word after a pause always is", () => {
    const result = opening("Delta epsilon zeta.", words(["Delta", "epsilon", "zeta."], 4 - DEFAULTS.headMin / 2))

    assert.equal(result.offsets[1]![0], 0)
    assert.equal(result.heads[0].trusted, false)
  })

  it("gives a leading token that normalises to nothing the opening's offset", () => {
    const result = opening("— Delta epsilon zeta.", words(["Delta", "epsilon", "zeta."], 2.5))

    assert.deepEqual(result.offsets[1], [-1500, -1500, -1000, -500])
  })

  describe("each accepted line's opening", () => {
    it("gives where Apple's first word sits from the line's start, and whether the line before matched", () => {
      const result = opening("Delta epsilon zeta.", words(["Delta", "epsilon", "zeta."], 2.5))

      assert.deepEqual(result.lines, [
        { firstMatched: true, prevMatched: false, rawMs: 0 },
        { firstMatched: true, prevMatched: true, rawMs: -1500 },
      ])
    })

    it("reports an opening after the line's start too, which `heads` leaves out", () => {
      const result = opening("Delta epsilon zeta.", words(["Delta", "epsilon", "zeta."], 4.3))

      assert.deepEqual(result.lines[1], { firstMatched: true, prevMatched: true, rawMs: 300 })
    })

    it("says when the first word went unmatched, and times the opening from the first word that did", () => {
      const result = opening("Omega epsilon zeta.", words(["Delta", "epsilon", "zeta."], 2.5))

      assert.deepEqual(result.lines[1], { firstMatched: false, prevMatched: true, rawMs: -1000 })
    })

    it("skips a leading token that normalises to nothing", () => {
      const result = opening("— Delta epsilon zeta.", words(["Delta", "epsilon", "zeta."], 2.5))

      assert.deepEqual(result.lines[1], { firstMatched: true, prevMatched: true, rawMs: -1500 })
    })

    it("has none for a declined line", () => {
      const result = opening("Nothing like it here.", words(["Delta", "epsilon", "zeta."], 4))

      assert.equal(result.offsets[1], null)
      assert.equal(result.lines[1], null)
    })
  })

  it("reports no opening for a line whose first word is on or after its start", () => {
    const result = opening("Delta epsilon zeta.", words(["Delta", "epsilon", "zeta."], 4))

    assert.deepEqual(result.heads, [])
    assert.deepEqual(result.offsets[1], [0, 500, 1000])
  })

  const shifted = (from, to, by) =>
    tenSentencesWords().map(w => (w.start >= from && w.start < to ? { ...w, start: w.start + by } : w))

  it("times a line whose words land seconds away from where interpolation put it", () => {
    const result = alignWords(tenSentences(), shifted(50, 60, DEFAULTS.timeTolerance + 5))

    assert.deepEqual(result.offsets[5], [8000, 8500, 9000, 9500])
    assert.equal(result.offsets.filter(Boolean).length, 10)
    assert.equal(result.ok, true)
  })

  it("times a run of such lines that fits inside one whisper cue", () => {
    const result = alignWords(tenSentences(), shifted(40, 60, DEFAULTS.timeTolerance + 5))

    assert.deepEqual(result.offsets[4], [8000, 8500, 9000, 9500])
    assert.deepEqual(result.offsets[5], [8000, 8500, 9000, 9500])
  })

  it("rejects a line whose words land further away than one whisper cue lasts", () => {
    const result = alignWords(tenSentences(), shifted(50, 60, DEFAULTS.cueSeconds + 5))

    assert.equal(result.offsets[5], null)
    assert.equal(result.offsets.filter(Boolean).length, 9)
    assert.equal(result.ok, true)
  })

  it("rejects a run of displaced lines longer than one whisper cue, which is a timeline and not a cue", () => {
    const result = alignWords(tenSentences(), shifted(40, 80, DEFAULTS.timeTolerance + 5))

    assert.deepEqual(
      result.declined.map(d => [d.index, d.reason]),
      [4, 5, 6, 7].map(index => [index, "out-of-window"]),
    )
  })

  it("refuses the whole episode when too few sentences survive", () => {
    const sentences = tenSentences()
    const whisper = tenSentencesWords().map(w => (w.start >= 30 ? { ...w, start: w.start + 60 } : w))
    const result = alignWords(sentences, whisper)

    assert.equal(result.ok, false)
    assert.match(result.warnings.join(" "), /coverage/i)
  })

  it("abandons the run when the two transcripts cannot be re-synced at all", () => {
    const sentences = Array.from({ length: 60 }, (_, n) => sentence(n, n + 1, `Sentence ${n} of the real episode.`))
    const whisper = Array.from({ length: 400 }, (_, n) => ({ text: `unrelated${n}`, start: n * 0.2 }))
    const result = alignWords(sentences, whisper)

    assert.equal(result.ok, false)
    assert.equal(result.offsets.filter(Boolean).length, 0)
    assert.match(result.warnings.join(" "), /re-sync|abandon/i)
  })

  it("times each occurrence of a repeated sentence on its own", () => {
    const sentences = [sentence(0, 2, "Right."), sentence(2, 4, "A line of its own."), sentence(4, 6, "Right.")]
    const result = alignWords(sentences, [
      ...words(["Right."], 0.2),
      ...words(["A", "line", "of", "its", "own."], 2),
      ...words(["Right."], 4.4),
    ])

    assert.deepEqual(result.offsets, [[200], [0, 500, 1000, 1500, 2000], [400]])
    assert.equal(result.stats.repeated, 2)
    assert.equal(result.stats.repeatedLines, 2)
  })

  it("does not count repeated sentences against the coverage floor", () => {
    // Otherwise an interview full of "Yeah." fails a check that exists to catch a wrong timeline.
    const sentences = [
      sentence(0, 2, "Yeah."),
      sentence(2, 4, "Yeah."),
      sentence(4, 6, "Yeah."),
      sentence(6, 8, "The only line that can be timed."),
    ]
    const result = alignWords(sentences, words(["The", "only", "line", "that", "can", "be", "timed."], 6))

    assert.equal(result.ok, true)
    assert.equal(result.stats.coverage, 1)
    assert.equal(result.stats.repeated, 0)
    assert.equal(result.stats.repeatedLines, 3)
  })

  it("says why each untimed sentence was declined", () => {
    const sentences = [
      ...tenSentences(),
      sentence(100, 102, "Right."),
      sentence(102, 104, "—"),
      sentence(104, 106, "Totally different words spoken here."),
      sentence(106, 108, "Right."),
    ]
    const whisper = [
      ...tenSentencesWords().map(w =>
        w.start >= 50 && w.start < 60 ? { ...w, start: w.start + DEFAULTS.cueSeconds + 10 } : w,
      ),
      ...words(["Right."], 100),
      ...words(["Something", "else", "entirely", "was", "said."], 104),
      ...words(["Right."], 106),
    ]
    const result = alignWords(sentences, whisper)

    assert.deepEqual(result.declined, [
      { index: 5, reason: "out-of-window", hits: 4, matchable: 4 },
      { index: 11, reason: "no-words", hits: 0, matchable: 0 },
      { index: 12, reason: "low-match", hits: 0, matchable: 5 },
    ])
  })

  it("survives empty input instead of throwing", () => {
    assert.equal(alignWords([], []).ok, false)
    assert.equal(alignWords([sentence(0, 1, "Anything at all.")], []).ok, false)
    assert.deepEqual(alignWords([], words(["Anything"], 0)).offsets, [])
  })

  it("reports what it matched", () => {
    const sentences = [sentence(0, 2, "Empathy and transparency matter.")]
    const result = alignWords(sentences, words(["Empathy", "and", "transparency", "matter."], 0))

    assert.equal(result.stats.sentences, 1)
    assert.equal(result.stats.accepted, 1)
    assert.equal(result.stats.tokens, 4)
    assert.equal(result.stats.matched, 4)
  })
})

describe("alignWords, each accepted line's closing", () => {
  const heard = (texts, start, step = 0.5) =>
    texts.map((text, i) => ({ text, start: start + i * step, end: start + (i + 1) * step }))
  const sentences = [sentence(0, 2, "We built it fast."), sentence(2, 4, "Then we moved on.")]
  const closingOf = apple => alignWords(sentences, apple).closings[0]!
  const span = (start, end) => ({ start, end })

  it("gives where Apple heard each word, and where Apple opens the next line", () => {
    assert.deepEqual(
      closingOf([...heard(["We", "built", "it", "fast."], 0), ...heard(["Then", "we", "moved", "on."], 2)]),
      {
        heard: [span(0, 0.5), span(0.5, 1), span(1, 1.5), span(1.5, 2)],
        gaps: [],
        next: 2,
      },
    )
  })

  it("gives the words Apple heard in place of a word that did not match", () => {
    const closing = closingOf([
      ...heard(["We", "built", "it", "quick."], 0),
      ...heard(["Then", "we", "moved", "on."], 2),
    ])

    assert.equal(closing.heard[3], null)
    assert.deepEqual(closing.gaps, [{ from: 3, to: 3, heard: [span(1.5, 2)] }])
  })

  it("gives every word Apple heard there, and none when Apple heard nothing", () => {
    const more = closingOf([
      ...heard(["We", "built", "it", "very", "quick."], 0, 0.25),
      ...heard(["Then", "we", "moved", "on."], 2),
    ])
    assert.deepEqual(more.gaps, [{ from: 3, to: 3, heard: [span(0.75, 1), span(1, 1.25)] }])

    const none = closingOf([...heard(["We", "built", "it"], 0), ...heard(["Then", "we", "moved", "on."], 2)])
    assert.deepEqual(none.gaps, [{ from: 3, to: 3, heard: [] }])
  })

  it("leaves Apple's words out of it when the next line's first word did not match either", () => {
    const closing = closingOf([
      ...heard(["We", "built", "it", "quick."], 0),
      ...heard(["Than", "we", "moved", "on."], 2),
    ])

    assert.deepEqual(closing.gaps, [{ from: 3, to: 3, heard: null }])
    assert.equal(closing.next, null)
  })

  it("gives a gap inside the line its neighbours on the line", () => {
    const closing = closingOf([
      ...heard(["We", "build", "it", "fast."], 0),
      ...heard(["Then", "we", "moved", "on."], 2),
    ])

    assert.deepEqual(closing.gaps, [{ from: 1, to: 1, heard: [span(0.5, 1)] }])
  })

  it("has no next opening on the last line, and none for a declined line", () => {
    const result = alignWords(sentences, [
      ...heard(["We", "built", "it", "fast."], 0),
      ...heard(["Then", "we", "moved", "on."], 2),
    ])
    assert.equal(result.closings[1]!.next, null)

    const declined = alignWords(
      [...sentences, sentence(4, 6, "Nothing like this was said.")],
      [...heard(["We", "built", "it", "fast."], 0), ...heard(["Then", "we", "moved", "on."], 2)],
      { minEpisodeCoverage: 0 },
    )
    assert.equal(declined.closings[2], null)
  })
})

describe("fuzzyGaps", () => {
  const sentences = [
    sentence(0, 3, "Things will move much faster than..."),
    sentence(5, 6, "Holy moly."),
    sentence(6, 9, "I can't even comprehend what that looks like."),
  ]
  const heard = (between: string[]) => [
    ...words(["Things", "will", "move", "much", "faster", "than..."], 0),
    ...words(between, 3, 0.3),
    ...words(["I", "can't", "even", "comprehend", "what", "that", "looks", "like."], 6),
  ]

  it("times a line whisper heard one letter off, between two lines it matched (Google is cooking…, L839)", () => {
    const result = alignWords(sentences, heard(["Oh,", "Molly."]), { minEpisodeCoverage: 0, fuzzyGaps: true })

    assert.deepEqual(result.offsets[1], [-2000, -1700])
    assert.deepEqual(result.offsets[2], [0, 500, 1000, 1500, 2000, 2500, 3000, 3500])
  })

  it("leaves it untimed without the option", () => {
    const result = alignWords(sentences, heard(["Oh,", "Molly."]), { minEpisodeCoverage: 0 })

    assert.equal(result.offsets[1], null)
  })

  it("leaves it untimed when whisper heard other words there", () => {
    const result = alignWords(sentences, heard(["of", "successful", "transportation."]), {
      minEpisodeCoverage: 0,
      fuzzyGaps: true,
    })

    assert.equal(result.offsets[1], null)
  })

  it("never gives a word the time of a later word in its own line", () => {
    const line = [
      sentence(0, 2, "Things will move much faster."),
      sentence(3, 8, "Seven alpha beta I mean it seven."),
      sentence(8, 9, "Then we moved on."),
    ]
    const result = alignWords(
      line,
      [
        ...words(["Things", "will", "move", "much", "faster."], 0),
        ...words(["zz", "I", "mean", "it", "seven"], 3),
        ...words(["Then", "we", "moved", "on."], 8),
      ],
      { minEpisodeCoverage: 0, fuzzyGaps: true },
    )

    assert.equal(result.offsets[1], null)
  })

  it("never takes a different first letter as the same word", () => {
    const result = alignWords(sentences, heard(["Oh,", "Polly."]), { minEpisodeCoverage: 0, fuzzyGaps: true })

    assert.equal(result.offsets[1], null)
  })
})
