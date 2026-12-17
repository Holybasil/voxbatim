import { describe, expect, it } from "vitest"

import nbest from "./__fixtures__/azure-nbest.json"
import fixtures from "./__fixtures__/azure-pronunciation.json"
import { assessmentHeader, isQuotaFailure, parseAssessment } from "./azure-pronunciation"

describe("assessmentHeader", () => {
  it("asks for phonemes, miscues and prosody against the caption as written", () => {
    const config = JSON.parse(Buffer.from(assessmentHeader("I don't want to do it."), "base64").toString("utf8"))
    expect(config).toEqual({
      ReferenceText: "I don't want to do it.",
      GradingSystem: "HundredMark",
      Granularity: "Phoneme",
      Dimension: "Comprehensive",
      EnableMiscue: true,
      EnableProsodyAssessment: true,
    })
  })

  it("asks what each sound was heard as only for the learner's take", () => {
    const config = JSON.parse(Buffer.from(assessmentHeader("a", { spoken: true }), "base64").toString("utf8"))
    expect(config.NBestPhonemeCount).toBe(5)
  })
})

describe("parseAssessment", () => {
  it("reads the scores, each word and its phonemes", () => {
    const parsed = parseAssessment(fixtures["want-to.original"])
    expect(parsed).not.toBeNull()
    expect(parsed?.accuracy).toBe(94)
    expect(parsed?.prosody).toBe(76.6)
    expect(parsed?.words.map(word => word.word)).toEqual(["i", "don't", "want", "to", "do", "it"])
    expect(parsed?.words[1]).toMatchObject({
      accuracy: 67,
      error: "None",
      offsetMs: 470,
      durationMs: 250,
      phonemes: [
        { phoneme: "d", accuracy: 75 },
        { phoneme: "ow", accuracy: 100 },
        { phoneme: "n", accuracy: 74 },
        { phoneme: "t", accuracy: 18 },
      ],
    })
  })

  it("reads Azure's syllables and what each sound was heard as", () => {
    const candidate = parseAssessment(nbest)?.words.find(word => word.word === "candidate")
    expect(candidate?.syllables).toEqual([
      { syllable: "kaen", grapheme: "can", accuracy: 25 },
      { syllable: "dih", grapheme: "di", accuracy: 0 },
      { syllable: "deyt", grapheme: "date", accuracy: 94 },
    ])
    expect(candidate?.phonemes[4]).toEqual({ phoneme: "ih", accuracy: 0, spoken: "d" })
  })

  it("leaves syllables and heard-as sounds out when Azure gives none", () => {
    const word = parseAssessment(fixtures["want-to.original"])?.words[1]
    expect(word?.phonemes[0]).toEqual({ phoneme: "d", accuracy: 75 })
  })

  it("keeps an omitted word with no phonemes", () => {
    const parsed = parseAssessment(fixtures["often-you-know.say-skip"])
    expect(parsed?.words.find(word => word.word === "you")).toMatchObject({
      accuracy: 0,
      error: "Omission",
      phonemes: [],
    })
  })

  it("refuses a body that heard nothing", () => {
    expect(parseAssessment({ RecognitionStatus: "NoMatch" })).toBeNull()
    expect(parseAssessment({ RecognitionStatus: "Success", NBest: [] })).toBeNull()
    expect(parseAssessment(null)).toBeNull()
  })
})

describe("isQuotaFailure", () => {
  it("is a refusal that says quota", () => {
    expect(isQuotaFailure(403, "Quota exceeded")).toBe(true)
    expect(isQuotaFailure(429, '{"error":{"message":"The quota has been exceeded."}}')).toBe(true)
  })

  it("is not a rate limit or another failure", () => {
    expect(isQuotaFailure(429, "Too many requests")).toBe(false)
    expect(isQuotaFailure(401, "Access denied due to invalid subscription key")).toBe(false)
    expect(isQuotaFailure(200, "quota")).toBe(false)
  })
})
