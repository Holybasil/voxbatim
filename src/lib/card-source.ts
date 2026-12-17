import { normalizeSelectedText } from "../../shared/selection.ts"
import { type Expression, type PlacedExpression, enrichOf, placeExpressions } from "./sentence-analysis"
import { type Unit, type UnitEnrich } from "./units-store"

export interface ReplySource {
  id: string
  expressions: readonly PlacedExpression[]
}

export interface CardSources {
  analysis: readonly PlacedExpression[]
  repliesNewestFirst: readonly ReplySource[]
}

type SavedCard = Pick<Unit, "selectedText" | "contentSource">

export type CardState = "unsaved" | "saved" | "updatable" | "revision"

const sameSpan = (expression: PlacedExpression, selectedText: string | null) =>
  selectedText !== null && normalizeSelectedText(expression.span) === selectedText

const inReply = (reply: ReplySource | undefined, selectedText: string | null) =>
  reply?.expressions.find(expression => sameSpan(expression, selectedText)) ?? null

export const effectiveSource = (unit: SavedCard, sources: CardSources): string | null => {
  if (unit.contentSource !== "") {
    const chosen = sources.repliesNewestFirst.find(reply => reply.id === unit.contentSource)
    if (inReply(chosen, unit.selectedText)) return unit.contentSource
  }
  if (sources.analysis.some(expression => sameSpan(expression, unit.selectedText))) return ""
  return sources.repliesNewestFirst.find(reply => inReply(reply, unit.selectedText))?.id ?? null
}

export const expressionAt = (
  sources: CardSources,
  source: string,
  selectedText: string | null,
): PlacedExpression | null =>
  source === ""
    ? (sources.analysis.find(expression => sameSpan(expression, selectedText)) ?? null)
    : inReply(
        sources.repliesNewestFirst.find(reply => reply.id === source),
        selectedText,
      )

export const expressionFor = (unit: SavedCard, sources: CardSources): PlacedExpression | null => {
  const source = effectiveSource(unit, sources)
  return source === null ? null : expressionAt(sources, source, unit.selectedText)
}

export const cardState = (
  unit: (SavedCard & Pick<Unit, "enrich">) | undefined,
  source: string | null,
  sources: CardSources,
  span: string,
): CardState => {
  if (!unit) {
    const revisesAnalysis = sources.analysis.some(expression => sameSpan(expression, normalizeSelectedText(span)))
    return source !== null && revisesAnalysis ? "revision" : "unsaved"
  }
  if (source === null || !unit.enrich) return "saved"
  if (!sources.analysis.some(expression => sameSpan(expression, unit.selectedText))) return "saved"
  return effectiveSource(unit, sources) === source ? "saved" : "updatable"
}

export const sourcesOf = (
  analysis: readonly PlacedExpression[],
  messages: readonly { id: string; role: "user" | "assistant"; expressions: readonly PlacedExpression[] }[],
): CardSources => ({
  analysis,
  repliesNewestFirst: messages
    .filter(message => message.role === "assistant")
    .map(message => ({ id: message.id, expressions: message.expressions }))
    .reverse(),
})

export const placeSources = (
  analysis: Expression[],
  repliesNewestFirst: readonly { id: string; expressions: Expression[] }[],
  sentenceText: string,
): CardSources => ({
  analysis: placeExpressions(analysis, sentenceText),
  repliesNewestFirst: repliesNewestFirst.map(reply => ({
    id: reply.id,
    expressions: placeExpressions(reply.expressions, sentenceText),
  })),
})

export const sourceExpression = (
  selectedText: string,
  sentenceText: string,
  expressions: Expression[],
): PlacedExpression | null =>
  placeExpressions(expressions, sentenceText).find(expression => sameSpan(expression, selectedText)) ?? null

export const senseOf = (expression: Pick<Expression, "sense_zh">) => expression.sense_zh.trim().slice(0, 200)

export const revisionEnrich = (sources: CardSources, span: string, revision: Expression): UnitEnrich | null => {
  const original = expressionAt(sources, "", normalizeSelectedText(span))
  const enrich = original ? enrichOf(original) : null
  return enrich ? { ...enrich, senseZh: senseOf(revision) } : null
}

export const bareExpression = ({
  surface,
  lemma,
  pos,
  type,
  sense_zh,
  note_zh,
  forms,
  example_en,
  example_zh,
}: Expression): Expression => ({ surface, lemma, pos, type, sense_zh, note_zh, forms, example_en, example_zh })
