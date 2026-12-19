import type { ReviewSource, Token } from "../../shared/review.ts"
import { foldWord, tokenize, tokensOf } from "../../shared/review.ts"

interface IndexedLine {
  slug: string
  name: string
  text: string
  tokens: Token[]
}

interface LibraryMatch {
  slug: string
  name: string
  text: string
  span: string
}

export interface ReviewSentence {
  source: ReviewSource
  slug: string | null
  episodeName: string | null
  text: string
  span: string
  zh: string | null
  unitId: string | null
}

export type SourceChoice =
  { source: "taken" } | { source: "generated" } | { source: "own" | "library"; sentence: ReviewSentence }

export const RARE_WORD_MAX = 50
const LIBRARY_LINES_PER_EXPRESSION = 3

export const lineKey = (slug, text) => `${slug}\u0000${text}`

export const buildLibraryIndex = episodes => {
  const lines: IndexedLine[] = []
  const postings = new Map<string, number[]>()
  for (const episode of episodes) {
    for (const text of episode.lines) {
      const tokens = tokenize(text)
      const at = lines.push({ slug: episode.slug, name: episode.name, text, tokens }) - 1
      for (const word of new Set(tokens.map(token => token.word))) {
        const list = postings.get(word)
        if (list) list.push(at)
        else postings.set(word, [at])
      }
    }
  }
  return { lines, postings }
}

const wordCount = (index, word) => index.postings.get(foldWord(word))?.length ?? 0

const needlesOf = forms => {
  const seen = new Set<string>()
  const needles: string[][] = []
  for (const form of forms) {
    const words = tokensOf(form)
    const key = words.join(" ")
    if (words.length === 0 || seen.has(key)) continue
    seen.add(key)
    needles.push(words)
  }
  return needles
}

export const isCommonExpression = (index, forms) => {
  const needles = needlesOf(forms)
  if (needles.length === 0) return true
  if (needles.some(needle => needle.length > 1)) return false
  return Math.max(...needles.map(([word]) => wordCount(index, word))) > RARE_WORD_MAX
}

const findNeedle = (tokens, needle) => {
  outer: for (let at = 0; at + needle.length <= tokens.length; at++) {
    for (let i = 0; i < needle.length; i++) if (tokens[at + i].word !== needle[i]) continue outer
    return { start: tokens[at].start, end: tokens[at + needle.length - 1].end }
  }
  return null
}

export const findLibraryMatches = (index, forms) => {
  const matches: LibraryMatch[] = []
  const seen = new Set<number>()
  for (const needle of needlesOf(forms)) {
    const candidates = needle
      .map(word => index.postings.get(word) ?? [])
      .reduce((rarest, list) => (list.length < rarest.length ? list : rarest))
    for (const at of candidates) {
      if (seen.has(at)) continue
      const line = index.lines[at]
      const found = findNeedle(line.tokens, needle)
      if (!found) continue
      seen.add(at)
      matches.push({ slug: line.slug, name: line.name, text: line.text, span: line.text.slice(found.start, found.end) })
    }
  }
  return matches
}

export const pickLibraryMatch = (matches, exclude) => {
  const usedSlugs = new Set(exclude.used.map(line => line.slug))
  const usedLines = new Set(exclude.used.map(line => lineKey(line.slug, line.text)))
  const fresh = matches.filter(match => {
    const key = lineKey(match.slug, match.text)
    return !exclude.slugs.has(match.slug) && !usedLines.has(key) && !exclude.taken?.has(key)
  })
  const ranked = [...fresh].sort(
    (a, b) => Number(usedSlugs.has(a.slug)) - Number(usedSlugs.has(b.slug)) || a.text.length - b.text.length,
  )
  return ranked[0] ?? null
}

export const ownToSentence = (own, episodeName): ReviewSentence => ({
  source: "own",
  slug: own.slug,
  episodeName,
  text: own.text,
  span: own.span,
  zh: own.zh,
  unitId: own.unitId,
})

export const pickOwnSentence = (own, attempts) => {
  const lastTested = new Map()
  for (const attempt of attempts) {
    if (attempt.source !== "own" || attempt.unitId === null) continue
    const previous = lastTested.get(attempt.unitId)
    if (previous === undefined || attempt.appliedAt > previous) lastTested.set(attempt.unitId, attempt.appliedAt)
  }
  const ranked = [...own].sort(
    (a, b) =>
      (lastTested.get(a.unitId) ?? "").localeCompare(lastTested.get(b.unitId) ?? "") ||
      a.savedAt.localeCompare(b.savedAt),
  )
  return ranked[0] ?? null
}

export const chooseSource = (input): SourceChoice | null => {
  if (input.own.length === 0) return null
  if (!input.mature) {
    const free = input.own.filter(sentence => !input.taken?.has(lineKey(sentence.slug, sentence.text)))
    const ownPick = pickOwnSentence(free, input.attempts)
    if (ownPick === null) return { source: "taken" }
    return { source: "own", sentence: ownToSentence(ownPick, input.episodeName(ownPick.slug)) }
  }

  const used = input.attempts
    .filter(attempt => attempt.source === "library" && attempt.slug !== null)
    .map(attempt => ({ slug: attempt.slug, text: attempt.sentenceText }))
  const usedLines = new Set(used.map(line => lineKey(line.slug, line.text)))
  if (usedLines.size >= LIBRARY_LINES_PER_EXPRESSION || isCommonExpression(input.library.index, input.forms)) {
    return { source: "generated" }
  }

  const match = pickLibraryMatch(findLibraryMatches(input.library.index, input.forms), {
    slugs: new Set(input.own.map(sentence => sentence.slug)),
    used,
    taken: input.taken,
  })
  if (match === null) return { source: "generated" }
  return {
    source: "library",
    sentence: {
      source: "library",
      slug: match.slug,
      episodeName: match.name,
      text: match.text,
      span: match.span,
      zh: input.library.translationOf(match.slug, match.text),
      unitId: null,
    },
  }
}
