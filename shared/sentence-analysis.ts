import { deriveKind, isWithinSentence, normalizeSelectedText } from "./selection.ts"

export interface JsonSchema {
  type?: string
  enum?: readonly (string | number)[]
  required?: readonly string[]
  properties?: Record<string, JsonSchema>
  additionalProperties?: boolean
  items?: JsonSchema
}

export const matchesSchema = (value: unknown, schema: JsonSchema): boolean => {
  if (schema.enum && !schema.enum.includes(value as string | number)) return false
  switch (schema.type) {
    case "string":
      return typeof value === "string"
    case "integer":
      return Number.isInteger(value)
    case "boolean":
      return typeof value === "boolean"
    case "array":
      return Array.isArray(value) && (!schema.items || value.every(item => matchesSchema(item, schema.items!)))
    case "object": {
      if (typeof value !== "object" || value === null || Array.isArray(value)) return false
      const record = value as Record<string, unknown>
      const properties = schema.properties ?? {}
      if ((schema.required ?? []).some(key => !(key in record))) return false
      if (schema.additionalProperties === false && Object.keys(record).some(key => !(key in properties))) return false
      return Object.entries(properties).every(([key, sub]) => !(key in record) || matchesSchema(record[key], sub))
    }
    default:
      return false
  }
}

const foldChar = (char: string) => {
  if ("‘’ʼ`".includes(char)) return "'"
  if ("“”".includes(char)) return '"'
  const lower = char.toLowerCase()
  return lower.length === 1 ? lower : char
}

const fold = (text: string) => Array.from(text, foldChar).join("")

export const isWordChar = (char: string | undefined) => char !== undefined && /[\p{L}\p{N}']/u.test(char)

export const locateSpan = (surface: string, sentence: string): string | null => {
  const wanted = surfaceKey(surface)
  if (wanted === "") return null
  const chars = Array.from(sentence)
  const haystack = chars.map(foldChar).join("")
  for (let at = haystack.indexOf(wanted); at !== -1; at = haystack.indexOf(wanted, at + 1)) {
    const before = haystack.slice(0, at)
    const startIndex = Array.from(before).length
    const endIndex = startIndex + Array.from(wanted).length
    if (isWordChar(chars[startIndex - 1]) || isWordChar(chars[endIndex])) continue
    const span = chars.slice(startIndex, endIndex).join("")
    if (!isWithinSentence(span, sentence) || deriveKind(span, sentence) !== "selection") return null
    return span
  }
  return null
}

const MAX_INSERTED_WORDS = 3

const MIN_RESTART_WORDS = 2

const wordsOf = (text: string) => {
  const chars = Array.from(text)
  const words: { text: string; start: number; end: number }[] = []
  let start = -1
  for (let index = 0; index <= chars.length; index++) {
    const inWord = index < chars.length && isWordChar(foldChar(chars[index]))
    if (inWord && start < 0) start = index
    if (!inWord && start >= 0) {
      words.push({ text: chars.slice(start, index).map(foldChar).join(""), start, end: index })
      start = -1
    }
  }
  return { chars, words }
}

export const locateGappedSpan = (surface: string, sentence: string): string | null => {
  const wanted = wordsOf(surface).words.map(word => word.text)
  if (wanted.length < 2) return null
  const { chars, words } = wordsOf(sentence)
  const allowed = Math.min(MAX_INSERTED_WORDS, wanted.length)
  const restart = (gap: string[], next: number) => {
    for (let length = Math.min(gap.length, next); length >= MIN_RESTART_WORDS; length--) {
      const repeated = wanted.slice(next - length, next)
      if (gap.slice(gap.length - length).every((word, index) => word === repeated[index])) return length
    }
    return 0
  }
  const inserted = (positions: number[]) =>
    positions.slice(1).reduce((sum, at, index) => {
      const gap = words.slice(positions[index] + 1, at).map(word => word.text)
      return sum + gap.length - restart(gap, index + 1)
    }, 0)
  let best: { first: number; last: number } | null = null
  for (let first = 0; first < words.length; first++) {
    if (words[first].text !== wanted[0]) continue
    const positions = [first]
    for (let next = 1; next < wanted.length; next++) {
      const previous = positions[next - 1]
      const found = words.findIndex((word, index) => index > previous && word.text === wanted[next])
      if (found === -1) break
      positions.push(found)
    }
    if (positions.length < wanted.length) continue
    const at = positions[positions.length - 1]
    if (at - first + 1 - wanted.length > allowed * 2 || inserted(positions) > allowed) continue
    if (!best || at - first < best.last - best.first) best = { first, last: at }
  }
  if (!best) return null
  const span = chars.slice(words[best.first].start, words[best.last].end).join("")
  return isWithinSentence(span, sentence) && deriveKind(span, sentence) === "selection" ? span : null
}

export const spanOf = (expression: { surface: string; forms: readonly string[] }, sentence: string) => {
  const candidates = [expression.surface, ...expression.forms]
  for (const candidate of candidates) {
    const found = locateSpan(candidate, sentence)
    if (found) return found
  }
  for (const candidate of candidates) {
    const found = locateGappedSpan(candidate, sentence)
    if (found) return found
  }
  return null
}

export const placeExpressions = <T extends { surface: string; forms: readonly string[] }>(
  expressions: readonly T[],
  sentence: string,
): (T & { span: string })[] =>
  expressions.flatMap(expression => {
    const span = spanOf(expression, sentence)
    return span === null ? [] : [{ ...expression, span }]
  })

const surfaceKey = (surface: string) => fold(normalizeSelectedText(surface))

export const plannedMismatch = (
  planned: readonly string[],
  expressions: readonly { surface: string; forms: readonly string[] }[],
  sentence: string,
): { notGiven: string[]; unplanned: string[] } | null => {
  const placed = placeExpressions(expressions, sentence)
  const plannedKeys = new Set(planned.map(surfaceKey))
  const placedKeys = new Set(placed.map(card => surfaceKey(card.surface)))
  const notGiven = planned.filter(surface => !placedKeys.has(surfaceKey(surface)))
  const unplanned = placed.map(card => card.surface).filter(surface => !plannedKeys.has(surfaceKey(surface)))
  return notGiven.length === 0 && unplanned.length === 0 ? null : { notGiven, unplanned }
}

export const analyzeMessage = (input: {
  episodeName: string
  before: string[]
  sentenceText: string
  after: string[]
  focus?: string | null
  learner?: string | null
}) =>
  [
    `<episode>${input.episodeName}</episode>`,
    `<before>\n${input.before.join("\n")}\n</before>`,
    `<sentence>${input.sentenceText}</sentence>`,
    `<after>\n${input.after.join("\n")}\n</after>`,
    ...(input.focus ? [`<focus>${input.focus}</focus>`] : []),
    ...(input.learner ? [`<learner>\n${input.learner}\n</learner>`] : []),
  ].join("\n")
