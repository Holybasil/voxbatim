import { type ClozePart, formWords, tokensOf } from "../../shared/review.ts"

export type BlankOutcome = "exact" | "spelling" | "form" | "wrong"

const SEVERITY: Record<BlankOutcome, number> = { exact: 0, spelling: 1, form: 2, wrong: 3 }

const GRADE_FOR_OUTCOME: Record<BlankOutcome, 1 | 2 | 3> = { exact: 3, spelling: 3, form: 2, wrong: 1 }

const editDistance = (a: string, b: string) => {
  const row = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i++) {
    let diagonal = row[0]
    row[0] = i
    for (let j = 1; j <= b.length; j++) {
      const above = row[j]
      row[j] = Math.min(row[j] + 1, row[j - 1] + 1, diagonal + (a[i - 1] === b[j - 1] ? 0 : 1))
      diagonal = above
    }
  }
  return row[b.length]
}

export const allowedTypos = (word: string) => (word.length < 4 ? 0 : word.length < 8 ? 1 : 2)

const wordOutcome = (typed: string, expected: string, variants: ReadonlySet<string>): BlankOutcome => {
  if (typed === expected) return "exact"
  if (variants.has(typed)) return "form"
  return editDistance(typed, expected) <= allowedTypos(expected) ? "spelling" : "wrong"
}

const worst = (outcomes: readonly BlankOutcome[]): BlankOutcome =>
  outcomes.reduce<BlankOutcome>((a, b) => (SEVERITY[b] > SEVERITY[a] ? b : a), "exact")

export const gradeBlank = (typed: string, expected: string, forms: readonly string[]): BlankOutcome => {
  const typedWords = tokensOf(typed)
  const expectedWords = tokensOf(expected)
  if (typedWords.length === 0) return "wrong"
  if (typedWords.length !== expectedWords.length) {
    return typedWords.join("") === expectedWords.join("") ? "spelling" : "wrong"
  }
  const variants = formWords(forms)
  return worst(typedWords.map((word, i) => wordOutcome(word, expectedWords[i], variants)))
}

interface ClozeResult {
  outcomes: BlankOutcome[]
  outcome: BlankOutcome
  grade: 1 | 2 | 3
}

export const gradeCloze = (answers: readonly string[], parts: readonly ClozePart[], forms: readonly string[]) => {
  const blanks = parts.filter(part => part.blank)
  const outcomes = blanks.map((blank, i) => gradeBlank(answers[i] ?? "", blank.text, forms))
  const outcome = worst(outcomes)
  return { outcomes, outcome, grade: GRADE_FOR_OUTCOME[outcome] } satisfies ClozeResult
}
