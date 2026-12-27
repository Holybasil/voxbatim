import { normalizeSelectedText } from "../../shared/selection.ts"
import { type Expression, type PlacedExpression, enrichOf, lemmaOf, placeExpressions } from "./sentence-analysis"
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

export type CardState = "unsaved" | "saved" | "updatable" | "revision" | "synced" | "superseded"

const sameSpan = (expression: PlacedExpression, selectedText: string | null) =>
  selectedText !== null && normalizeSelectedText(expression.span) === selectedText

const inReply = (reply: ReplySource | undefined, selectedText: string | null) =>
  reply?.expressions.find(expression => sameSpan(expression, selectedText)) ?? null

export const newestWith = (sources: CardSources, selectedText: string | null) =>
  sources.repliesNewestFirst.find(reply => inReply(reply, selectedText))?.id ?? null

const inAnalysis = (sources: CardSources, selectedText: string | null) =>
  sources.analysis.some(expression => sameSpan(expression, selectedText))

const earlierWith = (sources: CardSources, source: string, selectedText: string | null): string | null => {
  const at = sources.repliesNewestFirst.findIndex(reply => reply.id === source)
  const earlier = sources.repliesNewestFirst.slice(at + 1).find(reply => inReply(reply, selectedText))
  if (earlier) return earlier.id
  return inAnalysis(sources, selectedText) ? "" : null
}

export const effectiveSource = (unit: SavedCard, sources: CardSources): string | null => {
  if (unit.contentSource !== "") {
    const chosen = sources.repliesNewestFirst.find(reply => reply.id === unit.contentSource)
    if (inReply(chosen, unit.selectedText)) return unit.contentSource
  }
  if (inAnalysis(sources, unit.selectedText)) return ""
  return newestWith(sources, unit.selectedText)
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
    const selectedText = normalizeSelectedText(span)
    if (source === null || newestWith(sources, selectedText) !== source) return "unsaved"
    return earlierWith(sources, source, selectedText) === null ? "unsaved" : "revision"
  }
  if (source === null || !unit.enrich) return "saved"
  const used = effectiveSource(unit, sources)
  if (used === null) return "saved"
  const newest = newestWith(sources, unit.selectedText) === source
  const analyzed = inAnalysis(sources, unit.selectedText)
  if (used !== source || (analyzed && !newest)) return newest ? "updatable" : "superseded"
  const expression = expressionAt(sources, source, unit.selectedText)
  if (expression && revisionLemma(unit.enrich, expression).lemmaKey !== unit.enrich.lemmaKey) return "updatable"
  return analyzed ? "synced" : "saved"
}

export const jumpSource = (
  unit: Parameters<typeof cardState>[0],
  sources: CardSources,
  selectedText: string,
): string | null => {
  const newest = newestWith(sources, selectedText)
  return newest !== null && cardState(unit, newest, sources, selectedText) === "synced" ? "" : newest
}

export const diffBase = (
  unit: SavedCard | undefined,
  source: string,
  sources: CardSources,
  span: string,
): string | null => {
  const selectedText = unit?.selectedText ?? normalizeSelectedText(span)
  if (inAnalysis(sources, selectedText)) return ""
  return unit ? effectiveSource(unit, sources) : earlierWith(sources, source, selectedText)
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

export const revisionLemma = (
  stored: Pick<UnitEnrich, "lemmaKey" | "lemmaDisplay"> | null,
  revision: Pick<Expression, "lemma">,
) => {
  const saved = { lemmaKey: stored?.lemmaKey ?? "", lemmaDisplay: stored?.lemmaDisplay ?? "" }
  const revised = lemmaOf(revision)
  if (!revised) return saved
  const sameText = revised.lemmaDisplay.toLowerCase() === saved.lemmaDisplay.toLowerCase()
  return revised.lemmaKey === saved.lemmaKey && sameText ? saved : revised
}

export const revisionEnrich = (
  sources: CardSources,
  span: string,
  revision: Expression,
  source: string,
): UnitEnrich | null => {
  const base = diffBase(undefined, source, sources, span)
  const original = base === null ? null : expressionAt(sources, base, normalizeSelectedText(span))
  const enrich = enrichOf(original ?? revision)
  return enrich ? { ...enrich, ...revisionLemma(enrich, revision), senseZh: senseOf(revision) } : null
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
