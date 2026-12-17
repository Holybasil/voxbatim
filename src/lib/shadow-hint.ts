import {
  type AssessedPhoneme,
  type Classified,
  type IpaUnit,
  classify,
  joined,
  pieceText,
  spansOf,
  syllableCounts,
} from "../../shared/shadow.ts"
import type { AssessedWord } from "./azure-pronunciation"
import { sayable } from "./azure-tts"
import { respelledPieces } from "./ipa"

export interface HintPart {
  text: string
  weak: boolean
}

export interface ShadowHint {
  parts: HintPart[]
  phonetic: boolean
  message: string
  say: string | null
}

const normalized = (text: string) => text.toLowerCase().replace(/[‘’]/g, "'")
const trimmed = (token: string) => token.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "")

export const speakable = (token: string) => {
  const word = normalized(trimmed(token))
  return sayable(word) ? word : null
}

const messageOf = ({ kind, syllable, phoneme }: Classified, pieces: readonly IpaUnit[][]) => {
  if (kind === "unheard") return "This word wasn’t heard."
  if (kind === "unclear") return "Not clear, but no single sound stands out."
  const say = joined(pieces)
  if (kind === "dropped")
    return `You said “${joined(pieces, syllable ?? -1)}”. Say the “${joined([pieces[syllable ?? 0]])}”: ${say}.`
  const sound = pieces.flat().find(unit => phoneme !== null && phoneme >= unit.from && phoneme < unit.to)?.ipa
  if (kind === "ending") return `The “${sound}” at the end is missing: ${say}.`
  return `Say the “${sound}”: ${say}.`
}

const spelled = (word: string, graphemes: readonly (string | null)[]) => {
  if (graphemes.length === 0 || graphemes.some(grapheme => !grapheme)) return null
  if (normalized(graphemes.join("")) !== normalized(word)) return null
  let at = 0
  return graphemes.map(grapheme => {
    const text = word.slice(at, at + (grapheme?.length ?? 0))
    at += text.length
    return text
  })
}

const shapeOf = (learner: AssessedWord) => {
  const names = learner.phonemes.map(entry => entry.phoneme)
  const azure = learner.syllables ?? []
  const counts = syllableCounts(
    names,
    azure.map(syllable => syllable.syllable),
  )
  const syllables = counts
    ? counts.map((phonemes, i) => ({ grapheme: azure[i].grapheme, phonemes, accuracy: azure[i].accuracy }))
    : []
  return { names, syllables, respelled: respelledPieces(names, spansOf(names.length, syllables)) }
}

export const hintFor = (
  token: string,
  learner: AssessedWord,
  original: readonly AssessedPhoneme[] | null,
): ShadowHint => {
  const word = trimmed(token)
  const { names, syllables, respelled } = shapeOf(learner)
  const classified = classify({ error: learner.error, phonemes: learner.phonemes, original, syllables })
  const base = { message: messageOf(classified, respelled), say: speakable(token) }
  if (classified.kind === "unheard") return { parts: [{ text: word, weak: false }], phonetic: false, ...base }

  const weakAt = classified.kind === "unclear" ? -1 : (classified.syllable ?? -1)
  const pieces = spelled(
    word,
    syllables.map(syllable => syllable.grapheme),
  )
  if (pieces) return { parts: pieces.map((text, i) => ({ text, weak: i === weakAt })), phonetic: false, ...base }
  const sounds = respelled.map(pieceText)
  return { parts: sounds.map((text, i) => ({ text, weak: i === weakAt })), phonetic: true, ...base }
}

export const plainHint = (token: string, learner: AssessedWord, message?: string): ShadowHint => {
  const hint = hintFor(token, learner, null)
  return { ...hint, message: message ?? joined(shapeOf(learner).respelled) }
}
