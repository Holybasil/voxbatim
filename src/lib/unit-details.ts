import { lemmaKey } from "../../shared/lemma-key.ts"
import { expressionFor, placeSources } from "./card-source"
import type { Expression } from "./sentence-analysis"

export type ExpressionDetail = Pick<
  Expression,
  "lemma" | "pos" | "type" | "sense_zh" | "note_zh" | "example_en" | "example_zh"
>

const DETAIL_FIELDS = ["lemma", "pos", "type", "sense_zh", "note_zh", "example_en", "example_zh"] as const

export const toDetail = (expression: Expression): ExpressionDetail => ({
  lemma: expression.lemma,
  pos: expression.pos,
  type: expression.type,
  sense_zh: expression.sense_zh,
  note_zh: expression.note_zh,
  example_en: expression.example_en,
  example_zh: expression.example_zh,
})

export const pickDetail = (
  unit: {
    selectedText: string
    lemmaKey: string | null
    lemmaDisplay: string | null
    sentenceText: string
    contentSource: string
  },
  analysis: Expression[],
  repliesNewestFirst: readonly { id: string; expressions: Expression[] }[],
): ExpressionDetail | null => {
  const sources = placeSources(analysis, repliesNewestFirst, unit.sentenceText)
  const found =
    expressionFor(unit, sources) ??
    (unit.lemmaKey === null
      ? undefined
      : [sources.analysis, ...sources.repliesNewestFirst.map(reply => reply.expressions)]
          .flat()
          .find(expression => lemmaKey(expression.lemma) === unit.lemmaKey))
  if (!found) return null
  const detail = toDetail(found)
  return unit.lemmaDisplay ? { ...detail, lemma: unit.lemmaDisplay } : detail
}

export const isExpressionDetail = (value: unknown): value is ExpressionDetail =>
  typeof value === "object" &&
  value !== null &&
  DETAIL_FIELDS.every(field => typeof (value as Record<string, unknown>)[field] === "string")

export const isDetailMap = (value: unknown): value is Record<string, ExpressionDetail> =>
  typeof value === "object" && value !== null && !Array.isArray(value) && Object.values(value).every(isExpressionDetail)
