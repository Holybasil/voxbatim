import { describe, expect, it } from "vitest"

import nbest from "./__fixtures__/azure-nbest.json"
import { type AssessedWord, parseAssessment } from "./azure-pronunciation"
import { hintFor } from "./shadow-hint"

const assessed = parseAssessment(nbest)
const probe = (word: string): AssessedWord => {
  const found = assessed?.words.find(entry => entry.word === word)
  if (!found) throw new Error(`no ${word} in the probe fixture`)
  return found
}
const clean = (word: AssessedWord) => word.phonemes.map(p => ({ phoneme: p.phoneme, accuracy: 100 }))

const word = (
  phonemes: [string, number][],
  syllables: [string, string | null, number][],
  error = "Mispronunciation",
): AssessedWord => ({
  word: "",
  accuracy: 40,
  error,
  offsetMs: 0,
  durationMs: 0,
  phonemes: phonemes.map(([name, accuracy]) => ({ phoneme: name, accuracy })),
  syllables: syllables.map(([syllable, grapheme, accuracy]) => ({ syllable, grapheme, accuracy })),
})
const full = (learner: AssessedWord) => learner.phonemes.map(p => ({ phoneme: p.phoneme, accuracy: 100 }))

describe("hintFor", () => {
  it("dropped syllable: candidate read as can date, from Azure's own answer", () => {
    const learner = probe("candidate")
    expect(hintFor("candidate,", learner, clean(learner))).toEqual({
      parts: [
        { text: "can", weak: false },
        { text: "di", weak: true },
        { text: "date", weak: false },
      ],
      phonetic: false,
      message: "You said “kan·dayt”. Say the “dih”: kan·dih·dayt.",
      say: "candidate",
    })
  })

  it("points at the sound that fell short of the original, not the learner's lowest syllable", () => {
    const learner = word(
      [
        ["m", 90],
        ["ae", 80],
        ["n", 35],
        ["ax", 20],
        ["jh", 85],
        ["ax", 92],
        ["r", 90],
      ],
      [
        ["maen", "man", 62],
        ["ax", "a", 20],
        ["jhaxr", "ger", 88],
      ],
    )
    const original = full(learner).map((p, i) => (i === 3 ? { ...p, accuracy: 30 } : p))
    expect(hintFor("Manager", learner, original)).toMatchObject({
      parts: [
        { text: "Man", weak: true },
        { text: "a", weak: false },
        { text: "ger", weak: false },
      ],
      message: "Say the “n”: man·ə·jər.",
      say: "manager",
    })
  })

  it("the ending", () => {
    const learner = word(
      [
        ["k", 95],
        ["ae", 90],
        ["n", 92],
        ["d", 88],
        ["ih", 80],
        ["d", 90],
        ["ey", 95],
        ["t", 12],
      ],
      [
        ["kaen", "can", 92],
        ["dih", "di", 84],
        ["deyt", "date", 70],
      ],
    )
    expect(hintFor("candidate.", learner, full(learner))?.message).toBe("The “t” at the end is missing: kan·dih·dayt.")
  })

  it("a vowel heard as another vowel elsewhere is still Say the…, never what it was read as", () => {
    const learner = probe("describe")
    const hint = hintFor("describe", learner, clean(learner))
    expect(hint?.message).toBe("Say the “ə”: də·skrybe.")
    expect(hint?.message).not.toMatch(/not|instead|like/i)
  })

  it("a word never said", () => {
    const learner = word([], [], "Omission")
    expect(hintFor("“the", learner, [{ phoneme: "dh", accuracy: 90 }])).toEqual({
      parts: [{ text: "the", weak: false }],
      phonetic: false,
      message: "This word wasn’t heard.",
      say: "the",
    })
  })

  it("not clear when no single sound falls short", () => {
    const learner = word(
      [
        ["w", 55],
        ["ah", 58],
        ["z", 50],
      ],
      [["wahz", "was", 54]],
    )
    const original = [
      { phoneme: "w", accuracy: 80 },
      { phoneme: "ah", accuracy: 85 },
      { phoneme: "z", accuracy: 75 },
    ]
    expect(hintFor("was", learner, original)).toMatchObject({
      parts: [{ text: "was", weak: false }],
      message: "Not clear, but no single sound stands out.",
    })
  })

  it("no spelling split from Azure: the first line is the reading, the weak piece marked", () => {
    const learner = word(
      [
        ["t", 90],
        ["ow", 88],
        ["t", 92],
        ["ax", 20],
        ["l", 90],
        ["iy", 85],
      ],
      [
        ["tow", null, 89],
        ["tax", null, 40],
        ["liy", null, 88],
      ],
    )
    expect(hintFor("totally", learner, full(learner))).toEqual({
      parts: [
        { text: "toh", weak: false },
        { text: "tə", weak: true },
        { text: "lee", weak: false },
      ],
      phonetic: true,
      message: "Say the “ə”: toh·tə·lee.",
      say: "totally",
    })
  })

  it("a spelling split that does not spell the word back falls back to the reading", () => {
    const learner = word(
      [
        ["h", 90],
        ["ae", 30],
        ["n", 90],
      ],
      [["haen", "hands", 50]],
    )
    expect(hintFor("hands-on", learner, full(learner))?.phonetic).toBe(true)
  })

  it("has no speaker word for a token with digits", () => {
    const learner = word([], [], "Omission")
    expect(hintFor("2026", learner, null)?.say).toBeNull()
  })
})
