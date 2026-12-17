import { isRecord } from "../../shared/guards.ts"
import { type AssessedPhoneme } from "../../shared/shadow.ts"

export interface AssessedSyllable {
  syllable: string
  grapheme: string | null
  accuracy: number
}

export interface AssessedWord {
  word: string
  accuracy: number
  error: string
  offsetMs: number
  durationMs: number
  phonemes: AssessedPhoneme[]
  syllables?: AssessedSyllable[]
}

export interface Assessment {
  pron: number | null
  accuracy: number | null
  fluency: number | null
  completeness: number | null
  prosody: number | null
  words: AssessedWord[]
}

export const SPOKEN_CANDIDATES = 5

export const assessmentHeader = (referenceText: string, { spoken = false }: { spoken?: boolean } = {}) =>
  Buffer.from(
    JSON.stringify({
      ReferenceText: referenceText,
      GradingSystem: "HundredMark",
      Granularity: "Phoneme",
      Dimension: "Comprehensive",
      EnableMiscue: true,
      EnableProsodyAssessment: true,
      ...(spoken ? { NBestPhonemeCount: SPOKEN_CANDIDATES } : {}),
    }),
  ).toString("base64")

export const assessmentUrl = (region: string) =>
  `https://${region}.stt.speech.microsoft.com/speech/recognition/conversation/cognitiveservices/v1?language=en-US&format=detailed`

const numberOr = (value: unknown, fallback: number | null) =>
  typeof value === "number" && Number.isFinite(value) ? value : fallback

const TICKS_PER_MS = 10_000

const firstSpoken = (value: unknown) => {
  if (!Array.isArray(value)) return null
  const first: unknown = value[0]
  return isRecord(first) && typeof first.Phoneme === "string" ? first.Phoneme : null
}

const readPhoneme = (value: unknown): AssessedPhoneme | null => {
  if (!isRecord(value) || typeof value.Phoneme !== "string") return null
  const spoken = firstSpoken(value.NBestPhonemes)
  return { phoneme: value.Phoneme, accuracy: numberOr(value.AccuracyScore, 0) ?? 0, ...(spoken ? { spoken } : {}) }
}

const readSyllable = (value: unknown): AssessedSyllable | null =>
  isRecord(value) && typeof value.Syllable === "string"
    ? {
        syllable: value.Syllable,
        grapheme: typeof value.Grapheme === "string" ? value.Grapheme : null,
        accuracy: numberOr(value.AccuracyScore, 0) ?? 0,
      }
    : null

const readSyllables = (value: unknown) => {
  if (!Array.isArray(value) || value.length === 0) return {}
  const syllables = value.map(readSyllable)
  return syllables.every(syllable => syllable !== null) ? { syllables: syllables as AssessedSyllable[] } : {}
}

const readWord = (value: unknown): AssessedWord | null => {
  if (!isRecord(value) || typeof value.Word !== "string") return null
  const phonemes = Array.isArray(value.Phonemes) ? value.Phonemes.map(readPhoneme) : []
  if (phonemes.some(p => p === null)) return null
  return {
    word: value.Word,
    accuracy: numberOr(value.AccuracyScore, 0) ?? 0,
    error: typeof value.ErrorType === "string" ? value.ErrorType : "None",
    offsetMs: Math.round((numberOr(value.Offset, 0) ?? 0) / TICKS_PER_MS),
    durationMs: Math.round((numberOr(value.Duration, 0) ?? 0) / TICKS_PER_MS),
    phonemes: phonemes as AssessedPhoneme[],
    ...readSyllables(value.Syllables),
  }
}

export const parseAssessment = (body: unknown): Assessment | null => {
  if (!isRecord(body) || body.RecognitionStatus !== "Success" || !Array.isArray(body.NBest)) return null
  const best: unknown = body.NBest[0]
  if (!isRecord(best) || !Array.isArray(best.Words) || best.Words.length === 0) return null
  const words = best.Words.map(readWord)
  if (words.some(word => word === null)) return null
  return {
    pron: numberOr(best.PronScore, null),
    accuracy: numberOr(best.AccuracyScore, null),
    fluency: numberOr(best.FluencyScore, null),
    completeness: numberOr(best.CompletenessScore, null),
    prosody: numberOr(best.ProsodyScore, null),
    words: words as AssessedWord[],
  }
}

export const isQuotaFailure = (status: number, body: string) => status >= 400 && /quota/i.test(body)

export interface Recognized {
  text: string
  confidence: number
}

export const parseRecognition = (body: unknown): Recognized[] => {
  if (!isRecord(body) || body.RecognitionStatus !== "Success" || !Array.isArray(body.NBest)) return []
  return body.NBest.flatMap((entry: unknown) =>
    isRecord(entry) && typeof entry.Lexical === "string" && entry.Lexical.trim() !== ""
      ? [{ text: entry.Lexical.trim(), confidence: numberOr(entry.Confidence, 0) ?? 0 }]
      : [],
  )
}
