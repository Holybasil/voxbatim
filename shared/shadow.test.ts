import assert from "node:assert/strict"
import { describe, it } from "node:test"

import ipa from "./ipa.json" with { type: "json" }
import cases from "./shadow-cases.json" with { type: "json" }
import {
  SAYABLE,
  bare,
  classify,
  cutOffAtEnd,
  darkOf,
  displayWord,
  joined,
  piecesOf,
  spansOf,
  syllableCounts,
  unreleasedStop,
} from "./shadow.ts"
import type { AssessedPhoneme, Classified, ShadowWord } from "./shadow.ts"

const phoneme = ([name, accuracy, spoken]: (string | number)[]): AssessedPhoneme => ({
  phoneme: name as string,
  accuracy: accuracy as number,
  ...(spoken ? { spoken: spoken as string } : {}),
})
const syllable = ([grapheme, phonemes, accuracy]: (string | number)[]) => ({
  grapheme: grapheme as string,
  phonemes: phonemes as number,
  accuracy: accuracy as number,
})

describe("ipa.json", () => {
  it("has a symbol for each of the 40 sounds Azure names, and knows which are vowels", () => {
    const names =
      "aa ae ah ao aw ax ay b ch d dh eh er ey f g h ih iy jh k l m n ng ow oy p r s sh t th uh uw v w y z zh".split(
        " ",
      )
    assert.deepEqual(Object.keys(ipa.phonemes).sort(), names)
    assert.equal(names.length, 40)
    for (const vowel of ipa.vowels) assert.ok(names.includes(vowel), vowel)
    assert.equal(ipa.vowels.length, 16)
    assert.deepEqual(ipa.pairs, { "er r": "ɝ", "ax r": "ɚ" })
    assert.deepEqual(ipa.splitBeforeVowel, ["ax r"])
  })
})

const reading = (names, counts) =>
  joined(
    piecesOf(
      names,
      spansOf(
        names.length,
        counts.map(phonemes => ({ phonemes, accuracy: null })),
      ),
    ),
  )

describe("reading (shared/shadow-cases.json)", () => {
  for (const entry of cases.reading)
    it(entry.name, () => assert.equal(reading(entry.phonemes, entry.syllables), entry.out))
})

describe("syllableCounts (shared/shadow-cases.json)", () => {
  for (const entry of cases.syllableCounts)
    it(entry.name, () => assert.deepEqual(syllableCounts(entry.phonemes, entry.syllables), entry.out))
})

describe("classify (shared/shadow-cases.json)", () => {
  for (const entry of cases.classify)
    it(entry.name, () =>
      assert.deepEqual(
        classify({
          error: entry.error,
          phonemes: entry.phonemes.map(phoneme),
          original: entry.original && entry.original.map(phoneme),
          syllables: entry.syllables.map(syllable),
        }),
        entry.out,
      ),
    )
})

describe("cutOffAtEnd (shared/shadow-cases.json)", () => {
  type Spec = [learner: string | null, original: string | null, filler?: boolean]
  const said = ([learner, original, filler = false]: Spec, i: number): ShadowWord => ({
    text: `w${i}`,
    filler,
    learner: learner === null ? null : { accuracy: learner === "Omission" ? 0 : 90, error: learner, phonemes: [] },
    original: original === null ? null : { accuracy: 90, error: original, phonemes: [] },
    lit: true,
  })
  for (const entry of cases.cutOffAtEnd)
    it(entry.name, () => {
      const specs: Spec[] = [
        ...Array.from({ length: entry.said }, (): Spec => ["None", "None"]),
        ...Array.from({ length: entry.omitted }, (): Spec => ["Omission", "None"]),
      ]
      for (const [at, spec] of Object.entries(entry.replace ?? {})) specs[Number(at)] = spec as Spec
      specs.push(...((entry.append ?? []) as Spec[]))
      const words = specs.map(said).map(w => (entry.noOriginal ? { ...w, original: null } : w))
      assert.equal(cutOffAtEnd(words), entry.out)
    })
})

describe("displayWord", () => {
  it("is the caption word in lower case without the punctuation around it", () => {
    assert.equal(displayWord("Candidate,"), "candidate")
    assert.equal(displayWord("“hands-on”"), "hands-on")
    assert.equal(displayWord("don’t."), "don't")
  })
})

describe("bare", () => {
  it("lower-cases, straightens curly apostrophes and drops everything but letters, digits and apostrophes", () => {
    assert.equal(bare("Don’t,"), "don't")
    assert.equal(bare("“Hands-on”"), "handson")
    assert.equal(bare("2026."), "2026")
  })
})

describe("SAYABLE", () => {
  it("takes plain lower-case words, with an inner apostrophe or hyphen", () => {
    for (const word of ["candidate", "don't", "hands-on"]) assert.match(word, SAYABLE)
    for (const word of ["Candidate", "2026", "-on", "don't'"]) assert.doesNotMatch(word, SAYABLE)
  })
})

describe("unreleasedStop", () => {
  const ending = (sound: string): Classified => ({
    kind: "ending",
    syllable: 0,
    phoneme: 2,
    sound,
    said: null,
    say: "x",
  })

  it("lets a stop at a word's end go unreleased before a consonant", () => {
    assert.equal(unreleasedStop(ending("t"), "product"), true)
    assert.equal(unreleasedStop(ending("t"), "the"), true)
    assert.equal(unreleasedStop(ending("k"), "me"), true)
    assert.equal(unreleasedStop(ending("k"), "doing"), true)
  })

  it("still counts the stop before a vowel, at the end of the line, and any other sound", () => {
    assert.equal(unreleasedStop(ending("t"), "it"), false)
    assert.equal(unreleasedStop(ending("t"), undefined), false)
    assert.equal(unreleasedStop(ending("ŋ"), "to"), false)
    assert.equal(unreleasedStop({ ...ending("t"), kind: "sound" }, "product"), false)
  })
})

describe("darkOf", () => {
  const score = accuracies => ({
    accuracy: 60,
    error: "None",
    phonemes: accuracies.map(([phoneme, accuracy]) => ({ phoneme, accuracy })),
  })
  const that = {
    text: "that",
    filler: false,
    learner: score([
      ["dh", 90],
      ["ae", 90],
      ["t", 10],
    ]),
    original: score([
      ["dh", 90],
      ["ae", 90],
      ["t", 90],
    ]),
    lit: false,
  }
  const word = text => ({ text, filler: false, learner: score([["x", 90]]), original: null, lit: true })
  const row = words => ({
    day: "2026-12-10",
    at: "2026-12-10T10:00:00Z",
    slug: "s",
    sentence: "",
    score: 80,
    words,
    rawWords: null,
  })

  it("does not count an unreleased final /t/ before a consonant", () => {
    assert.equal(darkOf(row([that, word("product")]))[0], null)
  })

  it("still counts it before a vowel", () => {
    assert.equal(darkOf(row([that, word("it")]))[0]?.kind, "ending")
  })
})
