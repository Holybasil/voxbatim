import { inert } from "../../shared/inert.ts"
import { lemmaKey } from "../../shared/lemma-key.ts"
import contract from "../../shared/sentence-analysis.json"
import { type JsonSchema, matchesSchema, placeExpressions } from "../../shared/sentence-analysis.ts"
import { text } from "./units-payload"
import { type UnitEnrich } from "./units-store"

export const ANALYZE_SCHEMA: JsonSchema = contract.analyze.schema
export const ASK_SCHEMA: JsonSchema = contract.ask.schema
const STORED_ANALYSIS_SCHEMA: JsonSchema = {
  ...contract.analyze.schema,
  properties: { ...contract.analyze.schema.properties, ...contract.analyze.retiredProperties },
}
export const ANALYZE_MODEL_SCHEMA: JsonSchema = {
  ...contract.analyze.schema,
  required: [...contract.analyze.schema.required, ...Object.keys(contract.analyze.learnerProperties)],
  properties: { ...contract.analyze.schema.properties, ...contract.analyze.learnerProperties },
}

export const POS_VALUES = [
  "noun",
  "verb",
  "adjective",
  "adverb",
  "preposition",
  "conjunction",
  "pronoun",
  "determiner",
  "interjection",
  "phrase",
] as const

export const EXPRESSION_TYPES = ["word", "phrasal_verb", "idiom", "collocation", "phrase"] as const

export interface Expression {
  surface: string
  lemma: string
  pos: (typeof POS_VALUES)[number]
  type: (typeof EXPRESSION_TYPES)[number]
  sense_zh: string
  note_zh: string
  forms: string[]
  example_en: string
  example_zh: string
}

export interface Analysis {
  translation_zh?: string
  meaning_zh: string
  clean_en: string
  expressions: Expression[]
  grammar: { point: string; note_zh: string }[]
  confusables: { words: string[]; note_zh: string }[]
}

export type ModelAnalysis = Analysis & { based_on: string[] }

export interface AskReply {
  entries_to_give: string[]
  answer_zh: string
  expressions: Expression[]
  based_on: string[]
}

export interface PlacedExpression extends Expression {
  span: string
}

export interface PlacedAnalysis extends Omit<Analysis, "expressions"> {
  expressions: PlacedExpression[]
}

export interface MentorMessage {
  id: string
  role: "user" | "assistant"
  content: string
  expressions: PlacedExpression[]
  basedOn: string[]
  createdAt: string
  stopped?: boolean
}

export type AnalysisAnswer =
  { status: "done"; analysis: PlacedAnalysis; messages: MentorMessage[] } | { status: "pending" }

export const isAnalysis = (value: unknown): value is Analysis => matchesSchema(value, STORED_ANALYSIS_SCHEMA)

export const isModelAnalysis = (value: unknown): value is ModelAnalysis => matchesSchema(value, ANALYZE_MODEL_SCHEMA)

export const splitModelAnalysis = (value: ModelAnalysis): { analysis: Analysis; basedOn: string[] } => {
  const { based_on, ...analysis } = value
  return { analysis, basedOn: based_on }
}

export const isAskReply = (value: unknown): value is AskReply => matchesSchema(value, ASK_SCHEMA)

export const isExpressionList = (value: unknown): value is Expression[] =>
  matchesSchema(value, ANALYZE_SCHEMA.properties!.expressions)

export { placeExpressions }

export { plannedMismatch } from "../../shared/sentence-analysis.ts"

const settledItems = <T>(record: Record<string, unknown>, key: string, closed: boolean, schema: JsonSchema): T[] => {
  const value = record[key]
  if (!Array.isArray(value)) return []
  return (closed ? value : value.slice(0, -1)).filter(item => matchesSchema(item, schema)) as T[]
}

export const draftAnalysis = (partial: unknown, sentence: string): PlacedAnalysis | null => {
  if (typeof partial !== "object" || partial === null || Array.isArray(partial)) return null
  const record = partial as Record<string, unknown>
  const properties = ANALYZE_SCHEMA.properties!
  const present = Object.keys(properties).filter(key => key in record)
  const closed = (key: string) => present.indexOf(key) !== -1 && present.indexOf(key) < present.length - 1
  const text = (key: string) => (typeof record[key] === "string" ? (record[key] as string) : "")
  return {
    meaning_zh: text("meaning_zh"),
    clean_en: closed("clean_en") ? text("clean_en") : sentence,
    expressions: placeExpressions(
      settledItems(record, "expressions", closed("expressions"), properties.expressions.items!),
      sentence,
    ),
    grammar: settledItems(record, "grammar", closed("grammar"), properties.grammar.items!),
    confusables: settledItems(record, "confusables", closed("confusables"), properties.confusables.items!),
  }
}

export const draftReply = (partial: unknown): string => {
  const answer = (partial as { answer_zh?: unknown } | null)?.answer_zh
  return typeof answer === "string" ? answer : ""
}

export const lemmaOf = (expression: Pick<Expression, "lemma">) => {
  const key = lemmaKey(expression.lemma)
  return key === "" ? null : { lemmaKey: key, lemmaDisplay: expression.lemma.trim() }
}

export const enrichOf = (expression: Expression): UnitEnrich | null => {
  const lemma = lemmaOf(expression)
  if (!lemma) return null
  return {
    ...lemma,
    pos: expression.pos,
    lexicalType: expression.type,
    senseZh: expression.sense_zh.trim(),
    searchPatterns: [...new Set(expression.forms.map(form => form.trim().toLowerCase()).filter(Boolean))],
  }
}

export const MAX_CONTEXT_LINES = 2
export const MAX_LINE_LENGTH = 4000
export const MAX_QUESTION_LENGTH = 1000
export const MAX_NAME_LENGTH = 300
export const MAX_STOPPED_LENGTH = 8000

export interface AnalysisRequest {
  slug: string
  sentenceText: string
  episodeName: string
  before: string[]
  after: string[]
}

export interface AskRequest {
  id: string
  slug: string
  sentenceText: string
  question: string
}

export interface StopRequest {
  id: string
  slug: string
  sentenceText: string
  text: string
}

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/

export const askId = (value: unknown) => (typeof value === "string" && UUID.test(value) ? value : null)

const lines = (value: unknown) => {
  if (value === undefined) return []
  if (!Array.isArray(value) || value.length > MAX_CONTEXT_LINES) return null
  return value.every(line => text(line, MAX_LINE_LENGTH) !== null) ? (value as string[]) : null
}

export const parseAnalysisRequest = (body: unknown): AnalysisRequest | null => {
  if (typeof body !== "object" || body === null) return null
  const raw = body as Record<string, unknown>
  const slug = text(raw.slug, 200)
  const sentenceText = text(raw.sentenceText, MAX_LINE_LENGTH)
  const before = lines(raw.before)
  const after = lines(raw.after)
  if (!slug || !sentenceText || !before || !after) return null
  const episodeName = raw.episodeName === undefined ? "" : text(raw.episodeName, MAX_NAME_LENGTH)
  if (episodeName === null) return null
  return { slug, sentenceText, episodeName, before, after }
}

export const parseAskRequest = (body: unknown): AskRequest | null => {
  if (typeof body !== "object" || body === null) return null
  const raw = body as Record<string, unknown>
  const slug = text(raw.slug, 200)
  const sentenceText = text(raw.sentenceText, MAX_LINE_LENGTH)
  const question = text(raw.question, MAX_QUESTION_LENGTH)
  const id = raw.id === undefined ? crypto.randomUUID() : askId(raw.id)
  if (!slug || !sentenceText || !question || !id) return null
  return { id, slug, sentenceText, question: question.trim() }
}

export const parseStopRequest = (body: unknown): StopRequest | null => {
  if (typeof body !== "object" || body === null) return null
  const raw = body as Record<string, unknown>
  const id = askId(raw.id)
  const slug = text(raw.slug, 200)
  const sentenceText = text(raw.sentenceText, MAX_LINE_LENGTH)
  if (!id || !slug || !sentenceText || typeof raw.text !== "string" || raw.text.length > MAX_STOPPED_LENGTH) return null
  return { id, slug, sentenceText, text: raw.text }
}

export const askMessage = (input: {
  sentenceText: string
  analysis: Analysis
  saved: Expression[]
  related?: { id: string; text: string }[]
  goal?: string | null
  history: { role: "user" | "assistant"; content: string; expressions?: Expression[] }[]
  question: string
}) => {
  const analysis: Partial<Analysis> = { ...input.analysis }
  delete analysis.translation_zh
  return [
    `<sentence>${input.sentenceText}</sentence>`,
    `<analysis>\n${JSON.stringify(analysis)}\n</analysis>`,
    `<saved>\n${JSON.stringify(input.saved)}\n</saved>`,
    `<related>\n${(input.related ?? []).map(record => `[${record.id}] ${record.text}`).join("\n")}\n</related>`,
    `<goal>${inert(input.goal ?? "")}</goal>`,
    `<history>\n${input.history
      .map(
        turn =>
          `${turn.role === "user" ? "Learner" : "Mentor"}: ${turn.role === "user" ? inert(turn.content) : turn.content}` +
          (turn.expressions?.length ? `\nEntries: ${JSON.stringify(turn.expressions)}` : ""),
      )
      .join("\n\n")}\n</history>`,
    `<question>${inert(input.question)}</question>`,
  ].join("\n")
}

export type MentorStage = "reading" | "ready" | "split"

export const mentorStage = (input: {
  analysisDone: boolean
  messageCount: number
  asking: boolean
  askFailed: boolean
}): MentorStage => {
  if (!input.analysisDone) return "reading"
  return input.messageCount > 0 || input.asking || input.askFailed ? "split" : "ready"
}

export const ONE_MORE_SECOND = "One more second…"

export const mentorStatus = (input: {
  failed: boolean
  done: boolean
  thinking: string | null
  stored: boolean
  generated: boolean
}) => {
  if (input.failed) return "Hmm, that didn’t work"
  if (!input.done) return input.stored ? "Fetching…" : ONE_MORE_SECOND
  if (input.thinking !== null) return input.thinking
  return input.generated ? "Full explanation arrived!" : "Here’s what you viewed."
}
