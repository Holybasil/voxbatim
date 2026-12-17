import { describe, expect, it } from "vitest"

import fixtures from "./__fixtures__/azure-pronunciation.json"
import { type Assessment, parseAssessment } from "./azure-pronunciation"
import { judgeShadow } from "./shadow-verdict"

const read = (key: keyof typeof fixtures): Assessment => {
  const parsed = parseAssessment(fixtures[key])
  if (!parsed) throw new Error(`fixture ${key} did not parse`)
  return parsed
}

const WANT_TO = "I don't want to do it."
const OFTEN = "I often tell it, you know, build a prototype first."
const dark = (result: ReturnType<typeof judgeShadow>) => result.words.filter(word => !word.lit).map(word => word.text)

describe("judgeShadow", () => {
  it("lights every word when the original is held against itself", () => {
    for (const [text, key] of [
      [WANT_TO, "want-to.original"],
      [OFTEN, "often-you-know.original"],
      ["There's this idea that everyone's going to be an engineer.", "going-to-engineer.original"],
      ["I think you're going to get in trouble for that.", "going-to-trouble.original"],
    ] as const) {
      expect(dark(judgeShadow({ text, learner: read(key), original: read(key) }))).toEqual([])
    }
  })

  it("darkens do when it was read as go, though Azure calls the word fine", () => {
    const learner = read("want-to.wrong")
    expect(learner.words[4]).toMatchObject({ word: "do", error: "None", accuracy: 80 })
    expect(dark(judgeShadow({ text: WANT_TO, learner, original: read("want-to.original") }))).toEqual(["do"])
  })

  it("lights don't when the learner drops its t as the original does", () => {
    const learner = read("want-to.say")
    const dropped = {
      ...learner,
      words: learner.words.map(word =>
        word.word === "don't"
          ? { ...word, phonemes: word.phonemes.map(p => (p.phoneme === "t" ? { ...p, accuracy: 20 } : p)) }
          : word,
      ),
    }
    expect(dark(judgeShadow({ text: WANT_TO, learner: dropped, original: read("want-to.original") }))).toEqual([])
  })

  it("lights a final stop left unreleased before a consonant, but not one before a pause", () => {
    const original = read("want-to.original")
    const quiet = (word: string) => ({
      ...original,
      words: original.words.map(entry =>
        entry.word === word
          ? {
              ...entry,
              phonemes: entry.phonemes.map((p, i, all) => (i === all.length - 1 ? { ...p, accuracy: 10 } : p)),
            }
          : entry,
      ),
    })
    expect(dark(judgeShadow({ text: WANT_TO, learner: quiet("want"), original }))).toEqual([])
    expect(dark(judgeShadow({ text: WANT_TO, learner: quiet("it"), original }))).toEqual(["it."])
  })

  it("does not darken you know when it is skipped, and the score does not drop for it", () => {
    const original = read("often-you-know.original")
    const skipped = judgeShadow({ text: OFTEN, learner: read("often-you-know.say-skip"), original })
    expect(dark(skipped)).toEqual([])
    expect(skipped.words.filter(word => word.filler).map(word => word.text)).toEqual(["you", "know,"])
    const said = judgeShadow({ text: OFTEN, learner: read("often-you-know.say"), original })
    expect(skipped.score).toBeGreaterThanOrEqual(said.score)
  })

  it("darkens a word the learner skipped that is not a filler", () => {
    const learner = read("want-to.say")
    const skipped = {
      ...learner,
      words: learner.words.map(word =>
        word.word === "want" ? { ...word, accuracy: 0, error: "Omission", phonemes: [] } : word,
      ),
    }
    expect(dark(judgeShadow({ text: WANT_TO, learner: skipped, original: read("want-to.original") }))).toEqual(["want"])
  })

  it("never darkens a word with a figure, which Azure reads without its symbol", () => {
    const learner = read("percent.original")
    expect(learner.words[0]).toMatchObject({ word: "98", error: "Mispronunciation" })
    const text = "98% of the code I've written in the past six months has been written for me."
    expect(judgeShadow({ text, learner, original: read("percent.say") }).words[0]).toMatchObject({
      text: "98%",
      lit: true,
    })
    expect(dark(judgeShadow({ text, learner, original: null }))).toEqual([])
  })

  it("lines the caption's words up with Azure's past words it inserted", () => {
    const text = "We have creators now that are making like $13,000 a month."
    const result = judgeShadow({ text, learner: read("dollar.say"), original: read("dollar.original") })
    expect(result.words.map(word => word.text)).toEqual(text.split(" "))
    expect(result.words[8].learner?.accuracy).toBe(94)
  })

  it("never darkens a caption word Azure's words cannot be lined up with", () => {
    const learner: Assessment = {
      pron: 50,
      accuracy: 50,
      fluency: 50,
      completeness: 50,
      prosody: null,
      words: ["it's", "well", "known", "stuff"].map((word, i) => ({
        word,
        accuracy: word === "well" ? 10 : 100,
        error: word === "well" ? "Mispronunciation" : "None",
        offsetMs: i * 300,
        durationMs: 300,
        phonemes: [],
      })),
    }
    const result = judgeShadow({ text: "It's well-known stuff.", learner, original: null })
    expect(dark(result)).toEqual([])
    expect(result.words[1]).toMatchObject({ text: "well-known", learner: null, lit: true })
  })

  it("judges by Azure's own verdict when there is no original", () => {
    const learner = read("want-to.say")
    const missed = {
      ...learner,
      words: learner.words.map(word =>
        word.word === "it" ? { ...word, accuracy: 40, error: "Mispronunciation" } : word,
      ),
    }
    expect(dark(judgeShadow({ text: WANT_TO, learner: missed, original: null }))).toEqual(["it."])
    expect(dark(judgeShadow({ text: WANT_TO, learner: read("want-to.wrong"), original: null }))).toEqual([])
  })
})
