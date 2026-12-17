import { describe, expect, it } from "vitest"

import takes from "./__fixtures__/azure-word-takes.json"
import { type Assessment, parseAssessment, parseRecognition } from "./azure-pronunciation"
import { judgeWord } from "./word-verdict"

type Case = keyof typeof takes

const verdictOf = (name: Case) => judged(name).verdict

const judged = (name: Case) => {
  const take = takes[name]
  return judgeWord({
    token: take.token,
    learner: parseAssessment(take.scripted),
    heard: parseRecognition(take.plain),
  })
}

const passing: Assessment = {
  pron: 100,
  accuracy: 100,
  fluency: 100,
  completeness: 100,
  prosody: 100,
  words: [
    {
      word: "candidate",
      accuracy: 100,
      error: "None",
      offsetMs: 0,
      durationMs: 600,
      phonemes: ["k", "ae", "n", "d", "ih", "d", "ey", "t"].map(phoneme => ({ phoneme, accuracy: 100 })),
    },
  ],
}

describe("parseRecognition", () => {
  it("reads each candidate's words and how sure Azure was", () => {
    expect(parseRecognition(takes["they->there"].plain)).toEqual([{ text: "they", confidence: 0.8409237 }])
  })

  it("an empty candidate counts as nothing heard", () => {
    expect(parseRecognition(takes["I->I"].plain)).toEqual([])
  })

  it("no match counts as nothing heard", () => {
    expect(parseRecognition({ RecognitionStatus: "NoMatch", Offset: 0, Duration: 0 })).toEqual([])
    expect(parseRecognition({ RecognitionStatus: "InitialSilenceTimeout" })).toEqual([])
  })
})

describe("judgeWord", () => {
  it.each<Case>(["candidate->candidate", "the->the", "with->with", "there->there"])(
    "the word said well is right: %s",
    name => {
      expect(verdictOf(name)).toBe("right")
    },
  )

  it.each<Case>(["to->to", "for->for", "their->their"])("a homophone of the word is the word: %s", name => {
    expect(verdictOf(name)).toBe("right")
  })

  it.each<Case>(["I->I", "Lenny->Lenny", "Claude->Claude"])(
    "a word recognition could not make out, or made out without confidence, is judged on its sounds: %s",
    name => {
      expect(verdictOf(name)).toBe("right")
    },
  )

  it("another word said cleanly is not right, even though every sound scored 100", () => {
    expect(judged("they->there")).toMatchObject({ verdict: "other", hint: { message: "Sounded like “they”." } })
  })

  it("a word read right shows how it is split and said, nothing marked", () => {
    expect(judged("candidate->candidate")).toEqual({
      verdict: "right",
      hint: {
        parts: [
          { text: "can", weak: false },
          { text: "di", weak: false },
          { text: "date", weak: false },
        ],
        phonetic: false,
        message: "kan·dih·dayt",
        say: "candidate",
      },
    })
  })

  it.each<[Case, string]>([
    ["date->candidate", "date"],
    ["cat->candidate", "cat"],
    ["canada->candidate", "canada"],
  ])("a different word is named, and no sound marked: %s", (name, heard) => {
    const verdict = judged(name)
    expect(verdict).toMatchObject({ verdict: "other", hint: { message: `Sounded like “${heard}”.` } })
    if (verdict.verdict === "other") expect(verdict.hint.parts.every(part => !part.weak)).toBe(true)
  })

  it("a dropped syllable is wrong, with the hint for this take", () => {
    const verdict = judged("ipa_k_nde_t->candidate")
    expect(verdict.verdict).toBe("wrong")
    if (verdict.verdict !== "wrong") return
    expect(verdict.hint.parts).toEqual([
      { text: "can", weak: false },
      { text: "di", weak: true },
      { text: "date", weak: false },
    ])
    expect(verdict.hint.message).toMatch(/^You said/)
  })

  it("a part of the word heard without confidence is judged on its sounds and is not right", () => {
    expect(verdictOf("apple->pineapple")).toBe("wrong")
  })

  it("reading a whole sentence that contains the word is not the word", () => {
    expect(
      judgeWord({
        token: "candidate",
        learner: passing,
        heard: [{ text: "a strong candidate would describe it", confidence: 0.95 }],
      }),
    ).toMatchObject({ verdict: "other", hint: { message: "Sounded like “a strong candidate would describe it”." } })
    expect(verdictOf("sentence->design")).toBe("other")
  })

  it("a hyphenated word heard as separate words is still the word", () => {
    expect(
      judgeWord({ token: "full-time", learner: passing, heard: [{ text: "full time", confidence: 0.9 }] }).verdict,
    ).toBe("right")
  })

  it("punctuation around the caption's word does not matter", () => {
    expect(
      judgeWord({ token: "“Candidate,”", learner: passing, heard: [{ text: "candidate", confidence: 0.9 }] }).verdict,
    ).toBe("right")
  })

  it("nothing assessed, or the word left out, is not heard", () => {
    expect(judgeWord({ token: "candidate", learner: null, heard: [] })).toEqual({ verdict: "unheard" })
    const omitted = { ...passing, words: [{ ...passing.words[0], error: "Omission", accuracy: 0, phonemes: [] }] }
    expect(judgeWord({ token: "candidate", learner: omitted, heard: [] })).toEqual({ verdict: "unheard" })
  })
})
