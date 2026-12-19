import assert from "node:assert/strict"
import { describe, it } from "node:test"

import { droppedWordsBatch, findDroppedWords, insertAfterWord } from "./dropped-words.ts"
import type { Span } from "./silence.ts"

const ts = seconds => `00:00:${seconds.toFixed(3).padStart(6, "0")}`
const row = (start, end, text) => ({ startTime: ts(start), endTime: ts(end), text })
const spoken = (start, texts, step = 0.3) =>
  texts.map((text, k) => ({ start: start + k * step, end: start + (k + 1) * step, text }))

function scene({
  next = 6,
  run = ["to", "continue", "the", "work."],
  silence = [],
}: { next?: number; run?: string[]; silence?: Span[] } = {}) {
  const first = "We hand it to those teams."
  const second = "You are a deep thinker."
  return {
    rows: [row(0, next, first), row(next, next + 1.6, second)],
    timed: [
      [0, 300, 600, 900, 1200, 1500],
      [0, 300, 600, 900, 1200],
    ],
    served: [
      ...spoken(0, ["We", "hand", "it", "to", "those", "teams"]),
      ...spoken(1.9, run, 0.6),
      ...spoken(next, ["You", "are", "a", "deep", "thinker."]),
    ],
    silence,
  }
}

describe("findDroppedWords", () => {
  it("finds words Apple heard in voiced time the previous caption word swallowed", () => {
    const found = findDroppedWords(scene())

    assert.equal(found.length, 1)
    assert.deepEqual(
      { lineIndex: found[0].lineIndex, wordIndex: found[0].wordIndex, anchor: found[0].anchor, heard: found[0].heard },
      { lineIndex: 0, wordIndex: 5, anchor: "teams", heard: "to continue the work." },
    )
  })

  it("puts the run at the start of the next line when Apple ends a sentence before it", () => {
    const s = scene({ run: ["He", "said,"] })
    s.served = s.served.map(w => (w.text === "teams" ? { ...w, text: "teams." } : w))
    s.served = s.served.map(w => (w.text === "You" ? { ...w, text: "you" } : w))

    const found = findDroppedWords(s)
    assert.deepEqual(
      found.map(f => [f.lineIndex, f.wordIndex, f.heard, f.following]),
      [[1, -1, "He said,", "you"]],
    )
    assert.deepEqual(droppedWordsBatch(s.rows, found), [
      { line: 2, from: "You are a deep thinker.", to: "He said, you are a deep thinker.", dropTranslation: true },
    ])
  })

  it("keeps the run on the line it follows when Apple's sentence runs on into it", () => {
    assert.deepEqual(
      findDroppedWords(scene()).map(f => [f.lineIndex, f.wordIndex]),
      [[0, 5]],
    )
  })

  it("leaves the run alone when that time is silent", () => {
    assert.deepEqual(findDroppedWords(scene({ silence: [[1.6, 6]] })), [])
  })

  it("leaves the run alone when the caption words already fill the time", () => {
    assert.deepEqual(findDroppedWords(scene({ next: 1.9 })), [])
  })

  it("leaves fillers and style words alone", () => {
    assert.deepEqual(findDroppedWords(scene({ run: ["um", "you", "know"] })), [])
  })

  it("finds the run when the line it follows is said again later in the episode", () => {
    const s = scene()
    s.rows.push(row(7.6, 9.4, s.rows[0].text))
    s.timed.push([0, 300, 600, 900, 1200, 1500])
    s.served.push(...spoken(7.6, ["We", "hand", "it", "to", "those", "teams."]))

    assert.deepEqual(
      findDroppedWords(s).map(f => [f.lineIndex, f.heard]),
      [[0, "to continue the work."]],
    )
  })

  it("skips a line that has no word times", () => {
    assert.deepEqual(findDroppedWords({ ...scene(), timed: [null, null] }), [])
  })

  it("leaves a unit word alone when the line already writes it as a symbol", () => {
    const first = "We hand it to those $10."
    const s = scene({ run: ["dollar"] })
    s.rows[0].text = first
    s.timed = [
      [0, 300, 600, 900, 1200, 1500],
      [0, 300, 600, 900, 1200],
    ]
    s.served = s.served.map(w => (w.text === "teams" ? { ...w, text: "10" } : w))
    assert.deepEqual(findDroppedWords(s), [])
  })

  it("leaves the run alone when a filler sits in the captions there, since that time is not uncaptioned", () => {
    const first = "We hand it to those teams, um, you."
    const s = scene()
    s.rows[0].text = first
    s.timed = [
      [0, 300, 600, 900, 1200, 1500, 1700, 1900],
      [0, 300, 600, 900, 1200],
    ]
    s.served = [...s.served.slice(0, 6), ...spoken(1.9, ["I'm"], 0.6), ...spoken(2.5, ["you."]), ...s.served.slice(10)]
    assert.deepEqual(findDroppedWords(s), [])
  })
})

function misheardOpener({ opener = "Along", heard = "Among", run = ["model", "and", "future", "models."] } = {}) {
  const first = "We studied the alignment of this."
  const second = `${opener} those lines, we tried.`
  return {
    rows: [row(0, 6, first), row(6, 7.5, second)],
    timed: [
      [0, 300, 600, 900, 1200, 1500],
      [0, 300, 600, 900, 1200],
    ],
    served: [
      ...spoken(0, ["We", "studied", "the", "alignment", "of", "this"]),
      ...spoken(1.9, run, 0.6),
      ...spoken(6, [heard, "those", "lines,", "we", "tried."]),
    ],
    silence: [],
  }
}

describe("findDroppedWords, words Apple heard before a next line it opens differently", () => {
  it("finds the words at the end of the line when Apple hears the next line's first word one letter off", () => {
    const s = misheardOpener()
    const found = findDroppedWords(s)

    assert.deepEqual(
      found.map(f => [f.lineIndex, f.wordIndex, f.anchor, f.heard]),
      [[0, 5, "this", "model and future models."]],
    )
    assert.deepEqual(droppedWordsBatch(s.rows, found), [
      {
        line: 1,
        from: "We studied the alignment of this.",
        to: "We studied the alignment of this model and future models.",
        dropTranslation: true,
      },
    ])
  })

  it("keeps the words at the end of the line even when Apple ends a sentence before them", () => {
    const s = misheardOpener({ run: ["Model", "and", "future", "models."] })
    s.served = s.served.map(w => (w.text === "this" ? { ...w, text: "this." } : w))

    assert.deepEqual(
      findDroppedWords(s).map(f => [f.lineIndex, f.wordIndex, f.heard]),
      [[0, 5, "Model and future models."]],
    )
  })

  it("leaves it alone when a filler ends the line, so the words would land before it", () => {
    const s = misheardOpener()
    s.rows[0].text = "We studied the alignment of this, um."
    s.timed[0] = [0, 300, 600, 900, 1200, 1500, 1800]
    assert.deepEqual(findDroppedWords(s), [])
  })

  it("leaves it alone when a filler opens the next line", () => {
    const s = misheardOpener({ opener: "Um, along" })
    s.timed[1] = [0, 200, 300, 600, 900, 1200]
    assert.deepEqual(findDroppedWords(s), [])
  })

  it("leaves it alone when the two first words are two letters apart", () => {
    assert.deepEqual(findDroppedWords(misheardOpener({ heard: "Aloud" })), [])
  })

  it("leaves it alone when the two first words start with different letters", () => {
    assert.deepEqual(findDroppedWords(misheardOpener({ opener: "Long", heard: "Song" })), [])
  })

  it("leaves it alone when the first word is shorter than three letters", () => {
    assert.deepEqual(findDroppedWords(misheardOpener({ opener: "I'm", heard: "In" })), [])
  })

  it("leaves it alone when the extra words are only fillers", () => {
    assert.deepEqual(findDroppedWords(misheardOpener({ run: ["um", "you", "know"] })), [])
  })

  it("leaves it alone when the words Apple heard plus its first word are another spelling of ours", () => {
    assert.deepEqual(findDroppedWords(misheardOpener({ opener: "Anyways", heard: "Anyway", run: ["a"] })), [])
  })

  it("leaves it alone when the misheard word is the last word of the line, not the next line's first", () => {
    const s = misheardOpener()
    s.rows = [row(0, 6, "We bought pens, paper, etc."), row(6, 7.5, "And then we left.")]
    s.timed = [
      [0, 300, 600, 900, 1200],
      [0, 300, 600, 900],
    ]
    s.served = [
      ...spoken(0, ["We", "bought", "pens,", "paper,"]),
      ...spoken(1.2, ["et", "cetera."], 0.6),
      ...spoken(6, ["And", "then", "we", "left."]),
    ]
    assert.deepEqual(findDroppedWords(s), [])
  })

  it("leaves it alone in the middle of a line", () => {
    const s = misheardOpener()
    s.rows = [row(0, 6, "We studied along those lines today."), row(6, 7.5, "You are a deep thinker.")]
    s.timed = [
      [0, 300, 4000, 4300, 4600, 4900],
      [0, 300, 600, 900, 1200],
    ]
    s.served = [
      ...spoken(0, ["We", "studied"]),
      ...spoken(0.6, ["model", "and", "future", "models."], 0.8),
      ...spoken(4, ["among", "those", "lines", "today."]),
      ...spoken(6, ["You", "are", "a", "deep", "thinker."]),
    ]
    assert.deepEqual(findDroppedWords(s), [])
  })
})

describe("insertAfterWord", () => {
  it("drops the word's own punctuation for Apple's, then appends what Apple heard", () => {
    assert.equal(
      insertAfterWord("We hand it to those teams.", [
        { wordIndex: 5, anchor: "teams", heard: "to continue the work." },
      ]),
      "We hand it to those teams to continue the work.",
    )
  })

  it("keeps the line's closing punctuation when the inserted words end without any", () => {
    assert.equal(
      insertAfterWord("We hand it to those teams.", [{ wordIndex: 5, anchor: "teams", heard: "to continue" }]),
      "We hand it to those teams to continue.",
    )
  })

  it("puts the line's closing punctuation in place of the inserted words' own", () => {
    assert.equal(
      insertAfterWord("It makes my life less frantic.", [{ wordIndex: 5, anchor: "frantic.", heard: "Living hours," }]),
      "It makes my life less frantic. Living hours.",
    )
  })

  it("capitalises the next word when the inserted words close a sentence mid-line", () => {
    assert.equal(
      insertAfterWord("Get rid of the sloppy interface and figure it out.", [
        { wordIndex: 5, anchor: "interface.", heard: "The care." },
      ]),
      "Get rid of the sloppy interface. The care. And figure it out.",
    )
  })

  it("inserts inside a line and leaves every other character as it was", () => {
    assert.equal(
      insertAfterWord("A couple years ago,  we left.", [{ wordIndex: 1, anchor: "couple", heard: "of" }]),
      "A couple of years ago,  we left.",
    )
  })

  it("opens the line with the inserted words, the first word cased as Apple wrote it", () => {
    assert.equal(
      insertAfterWord("In, in, in certainly larger ones.", [
        { wordIndex: -1, anchor: "now?", heard: "Trending up", following: "in" },
      ]),
      "Trending up in, in, in certainly larger ones.",
    )
  })

  it("keeps the line's first word capitalised after inserted words that close a sentence", () => {
    assert.equal(
      insertAfterWord("Oh man.", [{ wordIndex: -1, anchor: "down.", heard: "No.", following: "oh," }]),
      "No. Oh man.",
    )
  })

  it("keeps the first word's case when Apple's next word is a different one", () => {
    assert.equal(
      insertAfterWord("I swear.", [{ wordIndex: -1, anchor: "it.", heard: "Wait,", following: "so" }]),
      "Wait, I swear.",
    )
  })

  it("opens and appends to the same line", () => {
    assert.equal(
      insertAfterWord("Okay, great.", [
        { wordIndex: 1, anchor: "great", heard: "work." },
        { wordIndex: -1, anchor: "thing.", heard: "He said,", following: "okay," },
      ]),
      "He said, okay, great work.",
    )
  })

  it("cases the first word as Apple wrote it even when words are also appended after it", () => {
    assert.equal(
      insertAfterWord("Okay.", [
        { wordIndex: 0, anchor: "okay", heard: "great work." },
        { wordIndex: -1, anchor: "thing.", heard: "He said,", following: "okay" },
      ]),
      "He said, okay great work.",
    )
  })

  it("applies several insertions to one line", () => {
    assert.equal(
      insertAfterWord("I said these memos were done.", [
        { wordIndex: 2, anchor: "these", heard: "memos," },
        { wordIndex: 4, anchor: "were", heard: "really" },
      ]),
      "I said these memos, memos were really done.",
    )
  })
})

describe("droppedWordsBatch", () => {
  it("gives retext one entry per line, by 1-based number, with the translation dropped", () => {
    const rows = [row(0, 1, "Hello there."), row(1, 2, "Bye now.")]

    assert.deepEqual(droppedWordsBatch(rows, [{ lineIndex: 1, wordIndex: 0, anchor: "Bye", heard: "for" }]), [
      { line: 2, from: "Bye now.", to: "Bye for now.", dropTranslation: true },
    ])
  })
})
