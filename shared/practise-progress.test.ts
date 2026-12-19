import assert from "node:assert/strict"
import { describe, it } from "node:test"

import { lessonDone, shadowWordDone } from "./practise-progress.ts"

const score = accuracy => ({ accuracy, error: "None", phonemes: [] })

const word = (
  text: string,
  {
    learner = score(95),
    lit = true,
    filler = false,
  }: { learner?: ReturnType<typeof score> | null; lit?: boolean; filler?: boolean } = {},
) => ({
  text,
  filler,
  learner,
  original: score(95),
  lit,
})

const take = (words, at = "2026-12-10T10:00:00Z") => ({
  day: at.slice(0, 10),
  at,
  slug: "an-episode",
  sentence: words.map(entry => entry.text).join(" "),
  score: 80,
  words,
  rawWords: null,
})

describe("lessonDone", () => {
  it("is done only once every question has an answer", () => {
    assert.equal(lessonDone(["q1", "q2", "q3"], new Set(["q1", "q3"])), false)
    assert.equal(lessonDone(["q1", "q2", "q3"], new Set(["q3", "q1", "q2"])), true)
  })

  it("ignores answers to questions outside the lesson", () => {
    assert.equal(lessonDone(["q1", "q2"], new Set(["q1", "other"])), false)
  })

  it("is not done when the lesson has no questions", () => {
    assert.equal(lessonDone([], new Set(["q1"])), false)
  })
})

describe("shadowWordDone", () => {
  it("is done once a later take reads the word clearly", () => {
    const takes = [take([word("The"), word("curious", { lit: false, learner: null }), word("thing")])]
    assert.equal(shadowWordDone("curious", takes), false)
    takes.push(take([word("The"), word("Curious,"), word("thing")]))
    assert.equal(shadowWordDone("curious", takes), true)
  })

  it("does not count a take where the word was not heard or is a filler", () => {
    const takes = [take([word("curious", { learner: null, lit: false })]), take([word("curious", { filler: true })])]
    assert.equal(shadowWordDone("curious", takes), false)
  })

  it("does not count a take the learner stopped part way through", () => {
    const omitted = { accuracy: 0, error: "Omission", phonemes: [] }
    const takes = [
      take([
        word("curious"),
        word("about", { learner: omitted, lit: false }),
        word("the", { learner: omitted, lit: false }),
        word("way", { learner: omitted, lit: false }),
      ]),
    ]
    assert.equal(shadowWordDone("curious", takes), false)
  })

  it("matches the word whatever its case and punctuation", () => {
    assert.equal(shadowWordDone("don't", [take([word("Don’t")])]), true)
  })
})
