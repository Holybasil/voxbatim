import {
  type AssessedPhoneme,
  DARK_BELOW,
  type ShadowWord,
  type ShadowWordScore,
  bare,
  classify,
  fallsShort,
  unreleasedStop,
} from "../../shared/shadow.ts"
import type { AssessedWord, Assessment } from "./azure-pronunciation"
import { markFillers } from "./fillers"

export interface ShadowVerdict {
  words: ShadowWord[]
  score: number
}

export interface JudgedShadow extends ShadowVerdict {
  heard: (AssessedWord | null)[]
}

const spoken = (assessment: Assessment) => assessment.words.filter(word => word.error !== "Insertion")

const align = (tokens: string[], words: AssessedWord[]): (AssessedWord | null)[] => {
  const a = tokens.map(bare)
  const b = words.map(word => bare(word.word))
  const table = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0))
  for (let i = a.length - 1; i >= 0; i--)
    for (let j = b.length - 1; j >= 0; j--)
      table[i][j] = a[i] !== "" && a[i] === b[j] ? table[i + 1][j + 1] + 1 : Math.max(table[i + 1][j], table[i][j + 1])
  const out: (AssessedWord | null)[] = tokens.map(() => null)
  let i = 0
  let j = 0
  while (i < a.length && j < b.length) {
    if (a[i] !== "" && a[i] === b[j]) {
      out[i] = words[j]
      i++
      j++
    } else if (table[i + 1][j] >= table[i][j + 1]) i++
    else j++
  }
  return out
}

const scoreOf = (word: AssessedWord | null): ShadowWordScore | null =>
  word && {
    accuracy: word.accuracy,
    error: word.error,
    phonemes: word.phonemes.map(({ phoneme, accuracy }) => ({ phoneme, accuracy })),
  }

const samePhonemes = (a: AssessedPhoneme[], b: AssessedPhoneme[]) =>
  a.length > 0 && a.length === b.length && a.every((p, i) => p.phoneme === b[i].phoneme)

const isDark = (learner: ShadowWordScore, original: ShadowWordScore | null, filler: boolean) => {
  if (learner.error === "Omission") return !filler && original?.error !== "Omission"
  if (!original) return learner.error === "Mispronunciation" || learner.accuracy < DARK_BELOW
  if (original.error === "Omission") return false
  if (fallsShort(learner.accuracy, original.accuracy)) return true
  return (
    samePhonemes(learner.phonemes, original.phonemes) &&
    learner.phonemes.some((p, i) => fallsShort(p.accuracy, original.phonemes[i].accuracy))
  )
}

const unreleased = (learner: ShadowWordScore, original: ShadowWordScore | null, next: string | undefined) =>
  unreleasedStop(
    classify({
      error: learner.error,
      phonemes: learner.phonemes,
      original: original && original.error !== "Omission" ? original.phonemes : null,
      syllables: [],
    }),
    next,
  )

export const judgeShadow = ({
  text,
  learner,
  original,
}: {
  text: string
  learner: Assessment
  original: Assessment | null
}): JudgedShadow => {
  const tokens = text.split(/\s+/).filter(Boolean)
  const fillers = markFillers(text)
  const mine = align(tokens, spoken(learner))
  const theirs = original ? align(tokens, spoken(original)) : tokens.map(() => null)

  const words = tokens.map((token, i): ShadowWord => {
    const learnerScore = scoreOf(mine[i])
    const originalScore = scoreOf(theirs[i])
    const lit =
      !learnerScore ||
      /\d/.test(token) ||
      !isDark(learnerScore, originalScore, fillers[i]) ||
      unreleased(learnerScore, originalScore, tokens[i + 1])
    return { text: token, filler: fillers[i], learner: learnerScore, original: originalScore, lit }
  })

  const counted = words.filter(word => word.learner && !(word.filler && word.learner.error === "Omission"))
  const score = counted.length
    ? Math.round((counted.reduce((sum, word) => sum + (word.learner?.accuracy ?? 0), 0) / counted.length) * 10) / 10
    : 0
  return { words, score, heard: mine }
}
