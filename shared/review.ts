import { HAS_TRANSLATION } from "./language.ts"

export const SOURCES = ["own", "library", "generated"] as const

export type ReviewSource = (typeof SOURCES)[number]

export type ExerciseKind = "translate" | "cloze"

export interface Token {
  word: string
  start: number
  end: number
}

const EDGE_PUNCTUATION = /^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu

export const foldWord = (word: string) => word.toLowerCase().replace(/[‘’ʼ`]/g, "'")

export const tokenize = (text: string): Token[] => {
  const tokens: Token[] = []
  for (const match of text.matchAll(/\S+/g)) {
    const trimmed = match[0].replace(EDGE_PUNCTUATION, "")
    if (trimmed === "") continue
    const start = match.index + match[0].search(/[\p{L}\p{N}]/u)
    tokens.push({ word: foldWord(trimmed), start, end: start + trimmed.length })
  }
  return tokens
}

export const tokensOf = (text: string) => tokenize(text).map(token => token.word)

export const containsWords = (words: readonly string[], needle: readonly string[]) => {
  outer: for (let at = 0; at + needle.length <= words.length; at++) {
    for (let i = 0; i < needle.length; i++) if (words[at + i] !== needle[i]) continue outer
    return true
  }
  return false
}

export type ClozePart = { text: string; blank: false } | { text: string; blank: true; index: number }

export const formWords = (forms: readonly string[]) => new Set(forms.flatMap(tokensOf))

export const clozeParts = (sentence: string, span: string, forms: readonly string[]): ClozePart[] | null => {
  const at = sentence.indexOf(span)
  if (span.trim() === "" || at === -1) return null
  const own = formWords(forms)
  const tokens = tokenize(span).map(token => ({ ...token, start: token.start + at, end: token.end + at }))
  const runs: { start: number; end: number }[] = []
  let previousOwn = false
  for (const token of tokens) {
    const isOwn = own.has(token.word)
    if (isOwn && previousOwn) runs[runs.length - 1].end = token.end
    else if (isOwn) runs.push({ start: token.start, end: token.end })
    previousOwn = isOwn
  }
  if (runs.length === 0) runs.push({ start: at, end: at + span.length })

  const parts: ClozePart[] = []
  let cursor = 0
  runs.forEach((run, index) => {
    if (run.start > cursor) parts.push({ text: sentence.slice(cursor, run.start), blank: false })
    parts.push({ text: sentence.slice(run.start, run.end), blank: true, index })
    cursor = run.end
  })
  if (cursor < sentence.length) parts.push({ text: sentence.slice(cursor), blank: false })
  return parts
}

export const pickExercise = (input: {
  source: ReviewSource
  repeat: boolean
  fuseTripped: boolean
  clozeable: boolean
  translates?: boolean
}): ExerciseKind | null => {
  const clozeOnly = input.fuseTripped || !(input.translates ?? HAS_TRANSLATION)
  if (input.source === "generated") return clozeOnly ? null : "translate"
  if ((input.repeat || clozeOnly) && input.clozeable) return "cloze"
  return clozeOnly ? null : "translate"
}

export const formsOf = (units: readonly { lemmaDisplay: string | null; searchPatterns: readonly string[] }[]) => {
  const forms = new Set<string>()
  for (const unit of units) {
    if (unit.lemmaDisplay) forms.add(unit.lemmaDisplay)
    for (const pattern of unit.searchPatterns) forms.add(pattern)
  }
  return [...forms]
}

export const latestContent = <T extends { contentUpdatedAt: string; createdAt: string }>(units: readonly T[]) =>
  units.reduce<T | undefined>(
    (best, unit) =>
      !best ||
      unit.contentUpdatedAt > best.contentUpdatedAt ||
      (unit.contentUpdatedAt === best.contentUpdatedAt && unit.createdAt >= best.createdAt)
        ? unit
        : best,
    undefined,
  )

const WORD = /[\p{L}\p{N}]/u

export const spanIndex = (sentence: string, span: string) => {
  if (span === "") return -1
  const wordStart = WORD.test(span[0])
  const wordEnd = WORD.test(span[span.length - 1])
  for (let at = sentence.indexOf(span); at !== -1; at = sentence.indexOf(span, at + 1)) {
    const before = at > 0 ? sentence[at - 1] : ""
    const after = sentence[at + span.length] ?? ""
    if ((!wordStart || !WORD.test(before)) && (!wordEnd || !WORD.test(after))) return at
  }
  return -1
}
