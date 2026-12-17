import { type ExerciseKind, type ReviewSource, clozeParts } from "../../shared/review.ts"

const GAP = "____"

export const splitAtSpan = (text: string, span: string) => {
  const at = span ? text.indexOf(span) : -1
  if (at === -1) return null
  return { before: text.slice(0, at), span, after: text.slice(at + span.length) }
}

export const maskedSentence = (
  question: { kind: ExerciseKind; source: ReviewSource; text: string; span: string },
  forms: readonly string[],
): string | null => {
  if (question.kind === "cloze") {
    const parts = clozeParts(question.text, question.span, forms)
    return parts ? parts.map(part => (part.blank ? GAP : part.text)).join("") : GAP
  }
  if (question.source === "generated") return null
  const split = splitAtSpan(question.text, question.span)
  return split ? `${split.before}${GAP}${split.after}` : question.text
}
