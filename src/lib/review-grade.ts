import { isRecord } from "../../shared/guards.ts"
import contract from "../../shared/review.json"
import { type ReviewSource, SOURCES } from "../../shared/review.ts"
import { type JsonSchema, matchesSchema } from "../../shared/sentence-analysis.ts"
import type { BlankOutcome } from "./cloze"
import type { ReviewGrade } from "./fsrs-card"
import { GRADE_BY, type GradeBy } from "./review-types"
import { optionalText, text } from "./units-payload"

export const GRADE_SCHEMA: JsonSchema = contract.grade.schema
export const SENSE_SCHEMA: JsonSchema = contract.sense.schema
export const SUMMARY_SCHEMA: JsonSchema = contract.summary.schema

export interface GradeIssue {
  where: string
  why_zh: string
}

export interface Grading {
  issues: GradeIssue[]
  comment_zh: string
  better_zh: string
  rating: 1 | 2 | 3
}

export interface SenseAnswer {
  sense_no: number
}

export type WeakProblem = "missed" | "not_understood" | "misread"

export interface Summary {
  overview_zh: string
  weak: { expression: string; problem: WeakProblem; note_zh: string }[]
}

export interface ClozeFeedback {
  kind: "cloze"
  answers: string[]
  expected: string[]
  outcomes: BlankOutcome[]
}

export const isGrading = (value: unknown): value is Grading => matchesSchema(value, GRADE_SCHEMA)
export const isSenseAnswer = (value: unknown): value is SenseAnswer => matchesSchema(value, SENSE_SCHEMA)
export const isSummary = (value: unknown): value is Summary => matchesSchema(value, SUMMARY_SCHEMA)

export const storedSummary = (value: unknown): Summary | null => {
  if (!isRecord(value)) return null
  const known = Object.fromEntries(Object.keys(SUMMARY_SCHEMA.properties ?? {}).map(key => [key, value[key]]))
  return isSummary(known) ? known : null
}

const asData = (text: string) => text.replace(/</g, "＜").replace(/>/g, "＞")

export const gradeMessage = (input: {
  sentence: string
  span: string
  lemma: string
  senseZh: string
  reference: string | null
  answer: string
}) =>
  [
    `<sentence>${input.sentence}</sentence>`,
    `<span>${input.span}</span>`,
    `<expression>${input.lemma} — ${input.senseZh}</expression>`,
    ...(input.reference ? [`<reference>${input.reference}</reference>`] : []),
    `<answer>${asData(input.answer)}</answer>`,
  ].join("\n")

export const senseMessage = (input: {
  lemma: string
  senses: { sense_no: number; sense_zh: string; example: string }[]
  next: { sense_zh: string; sentence: string }
}) =>
  [
    `<expression>${input.lemma}</expression>`,
    `<senses>\n${JSON.stringify(input.senses)}\n</senses>`,
    `<new>\n${JSON.stringify(input.next)}\n</new>`,
  ].join("\n")

export const summaryMessage = (input: { attempts: unknown[]; suspended: string[] }) =>
  [
    `<attempts>\n${JSON.stringify(input.attempts)}\n</attempts>`,
    `<suspended>\n${JSON.stringify(input.suspended)}\n</suspended>`,
  ].join("\n")

const settledArray = <T>(record: Record<string, unknown>, key: string, accept: (item: unknown) => item is T): T[] => {
  const value = record[key]
  if (!Array.isArray(value)) return []
  const keys = Object.keys(record)
  const closed = keys.indexOf(key) < keys.length - 1
  return (closed ? value : value.slice(0, -1)).filter(accept)
}

const textOf = (record: Record<string, unknown>, key: string) =>
  typeof record[key] === "string" ? (record[key] as string) : ""

export type GradingDraft = Omit<Grading, "rating"> & { rating: Grading["rating"] | null }

export const draftGrading = (partial: unknown): GradingDraft => {
  const record = isRecord(partial) ? partial : {}
  const issueSchema = GRADE_SCHEMA.properties!.issues.items!
  const rating = record.rating === 1 || record.rating === 2 || record.rating === 3 ? record.rating : null
  return {
    issues: settledArray(record, "issues", (issue): issue is GradeIssue => matchesSchema(issue, issueSchema)),
    comment_zh: textOf(record, "comment_zh"),
    better_zh: textOf(record, "better_zh"),
    rating,
  }
}

export const draftSummary = (partial: unknown): Summary => {
  const record = isRecord(partial) ? partial : {}
  const weakSchema = SUMMARY_SCHEMA.properties!.weak.items!
  return {
    overview_zh: textOf(record, "overview_zh"),
    weak: settledArray(record, "weak", (item): item is Summary["weak"][number] => matchesSchema(item, weakSchema)),
  }
}

export const GRADE_LABELS: Record<ReviewGrade, string> = { 1: "Again", 2: "Hard", 3: "Good", 4: "Easy" }

export const defaultGrade = (base: 1 | 2 | 3, textShown: boolean): ReviewGrade =>
  textShown ? (Math.min(base, 2) as ReviewGrade) : base

export const SESSION_ID = /^\d{4}-\d{2}-\d{2}$/
export const MAX_ANSWER_LENGTH = 1000
export const MAX_SENTENCE_LENGTH = 4000
export const MAX_BLANKS = 10

const DAY_MS = 86_400_000

const int = (value: unknown, min: number, max: number) =>
  Number.isInteger(value) && (value as number) >= min && (value as number) <= max ? (value as number) : null

const sessionIdOf = (value: unknown) => (typeof value === "string" && SESSION_ID.test(value) ? value : null)

export interface TodayRequest {
  sessionId: string
  dayStart: Date
  dayEnd: Date
}

export const parseTodayRequest = (body: unknown): TodayRequest | null => {
  if (!isRecord(body)) return null
  const sessionId = sessionIdOf(body.sessionId)
  const dayStart = typeof body.dayStart === "string" ? new Date(body.dayStart) : null
  const dayEnd = typeof body.dayEnd === "string" ? new Date(body.dayEnd) : null
  if (!sessionId || !dayStart || !dayEnd || Number.isNaN(dayStart.getTime()) || Number.isNaN(dayEnd.getTime())) {
    return null
  }
  const span = dayEnd.getTime() - dayStart.getTime()
  if (span < DAY_MS - 2 * 3_600_000 || span > DAY_MS + 2 * 3_600_000) return null
  return { sessionId, dayStart, dayEnd }
}

export interface SentenceRef {
  source: ReviewSource
  slug: string | null
  sentenceText: string
  span: string
  unitId: string | null
}

const parseSentenceRef = (body: Record<string, unknown>): SentenceRef | null => {
  const source = SOURCES.includes(body.source as ReviewSource) ? (body.source as ReviewSource) : null
  const slug = optionalText(body.slug, 200)
  const unitId = optionalText(body.unitId, 200)
  const sentenceText = text(body.sentenceText, MAX_SENTENCE_LENGTH)
  const span = typeof body.span === "string" && body.span.length <= MAX_SENTENCE_LENGTH ? body.span : null
  if (source === null || slug === undefined || unitId === undefined || sentenceText === null || span === null) {
    return null
  }
  if (source === "own" && (slug === null || unitId === null)) return null
  if (source === "library" && slug === null) return null
  return { source, slug, sentenceText, span, unitId: source === "own" ? unitId : null }
}

export interface CardRef {
  attemptId: string
  sessionId: string
  lemmaKey: string
  senseNo: number
}

const parseCardRef = (body: Record<string, unknown>): CardRef | null => {
  const attemptId = text(body.attemptId, 200)
  const sessionId = sessionIdOf(body.sessionId)
  const lemmaKey = text(body.lemmaKey, 200)
  const senseNo = int(body.senseNo, 1, 1000)
  if (!attemptId || !sessionId || !lemmaKey || senseNo === null) return null
  return { attemptId, sessionId, lemmaKey, senseNo }
}

export interface GradeRequest extends CardRef, SentenceRef {
  answer: string
  textShown: boolean
  replays: number
}

export const parseGradeRequest = (body: unknown): GradeRequest | null => {
  if (!isRecord(body)) return null
  const card = parseCardRef(body)
  const sentence = parseSentenceRef(body)
  const answer = text(body.answer, MAX_ANSWER_LENGTH)
  const replays = int(body.replays, 0, 1000)
  if (!card || !sentence || !answer || typeof body.textShown !== "boolean" || replays === null) return null
  return { ...card, ...sentence, answer: answer.trim(), textShown: body.textShown, replays }
}

export interface AnswerRequest extends CardRef {
  rowVersion: number
  grade: ReviewGrade
  gradeBy: GradeBy
  textShown: boolean
  replays: number
  cloze: (SentenceRef & { answers: string[] }) | null
}

export const parseAnswerRequest = (body: unknown): AnswerRequest | null => {
  if (!isRecord(body)) return null
  const card = parseCardRef(body)
  const rowVersion = int(body.rowVersion, 0, 1_000_000)
  const grade = int(body.grade, 1, 4) as ReviewGrade | null
  const gradeBy = GRADE_BY.includes(body.gradeBy as GradeBy) ? (body.gradeBy as GradeBy) : null
  const replays = int(body.replays, 0, 1000)
  if (!card || rowVersion === null || grade === null || gradeBy === null) return null
  if (typeof body.textShown !== "boolean" || replays === null) return null
  if (gradeBy !== "user" && grade === 4) return null

  let cloze: AnswerRequest["cloze"] = null
  if (body.kind === "cloze") {
    const sentence = parseSentenceRef(body)
    const answers = body.answers
    if (
      !sentence ||
      sentence.source === "generated" ||
      !Array.isArray(answers) ||
      answers.length === 0 ||
      answers.length > MAX_BLANKS ||
      !answers.every(answer => typeof answer === "string" && answer.length <= 200)
    ) {
      return null
    }
    cloze = { ...sentence, answers: answers as string[] }
  } else if (body.kind !== "translate") return null

  return { ...card, rowVersion, grade, gradeBy, textShown: body.textShown, replays, cloze }
}

export const parseSummaryRequest = (body: unknown): { sessionId: string } | null => {
  if (!isRecord(body)) return null
  const sessionId = sessionIdOf(body.sessionId)
  return sessionId ? { sessionId } : null
}
