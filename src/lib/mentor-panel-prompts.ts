import { inert } from "../../shared/inert.ts"
import { promptText } from "../../shared/language.ts"
import contract from "../../shared/mentor-panel.json"
import { type JsonSchema, matchesSchema } from "../../shared/sentence-analysis.ts"
import {
  type FromPractice,
  type PageContent,
  type PageRequest,
  pageBlock,
  pageFits,
  parseFromPractice,
  parsePageRequest,
} from "./mentor-page-context"
import type { ReviewRecord } from "./mentor-review-today"
import { type Place, dayOfStart, parsePlace } from "./mentor-scope"
import { type LessonBody, boundedText, idOf, isChoice } from "./practice-flow"
import { MAX_QUESTION_LENGTH, MAX_STOPPED_LENGTH, askId } from "./sentence-analysis"

export const PRACTICE_SYSTEM = promptText(contract.practice.system)
export const PRACTICE_SCHEMA: JsonSchema = contract.practice.schema
export const CHAT_SYSTEM = promptText(contract.chat.system)
export const CHAT_SCHEMA: JsonSchema = contract.chat.schema

export interface PracticeReply {
  out_of_scope: boolean
  reply_zh: string
}

export interface ChatReply {
  answer_zh: string
  based_on: string[]
  follow_ups: string[]
}

export const isPracticeReply = (value: unknown): value is PracticeReply => matchesSchema(value, PRACTICE_SCHEMA)
export const isChatReply = (value: unknown): value is ChatReply => matchesSchema(value, CHAT_SCHEMA)

export interface PracticeTurn {
  question: string
  answered: string
  correct: boolean
}

export const practiceMessage = (input: {
  item: string
  lesson: LessonBody | null
  openQuestionId: string | null
  attempts: PracticeTurn[]
  message: string
}) => {
  const lesson = input.lesson
    ? {
        why: input.lesson.whyZh ?? input.lesson.intro?.noteZh ?? null,
        examples: input.lesson.examples.map(example => example.sentence),
        questions: input.lesson.questions.map(question => ({
          type: question.type,
          sentence: question.sentence,
          expression: question.span,
          ...(isChoice(question) ? { options: question.options } : {}),
          open: question.id === input.openQuestionId,
        })),
      }
    : null
  return [
    `<item>${input.item}</item>`,
    `<lesson>\n${JSON.stringify(lesson)}\n</lesson>`,
    `<attempts>\n${JSON.stringify(input.attempts)}\n</attempts>`,
    `<message>${input.message}</message>`,
  ].join("\n")
}

export interface ChatMessage {
  id: string
  role: "user" | "mentor"
  text: string
  basedOn: string[]
  page: string | null
  createdAt: string
  stopped?: boolean
  outOfScope?: boolean
  followUps?: string[]
}

export interface ChatRecord {
  id: string
  text: string
}

const historyTurn = (turn: { role: "user" | "mentor"; text: string; page: string | null }) =>
  turn.role === "user" ? `Learner: ${turn.page ? `[${turn.page}] ` : ""}${turn.text}` : `Mentor: ${turn.text}`

export const chatMessage = (input: {
  goal: string | null
  profile: ChatRecord[]
  saved: ChatRecord[]
  practice: ChatRecord | null
  review: ReviewRecord | null
  shadowing: ChatRecord | null
  history: { role: "user" | "mentor"; text: string; page: string | null }[]
  page: PageContent | null
  fromPractice: FromPractice | null
  message: string
}) =>
  [
    `<goal>${inert(input.goal ?? "")}</goal>`,
    `<profile>\n${input.profile.map(record => `[${record.id}] ${record.text}`).join("\n")}\n</profile>`,
    `<saved>\n${input.saved.map(record => `[${record.id}] ${record.text}`).join("\n")}\n</saved>`,
    `<practice>\n${input.practice ? `[${input.practice.id}] ${input.practice.text}` : ""}\n</practice>`,
    `<review>\n${input.review ? `${input.review.id ? `[${input.review.id}] ` : ""}${input.review.text}` : ""}\n</review>`,
    `<shadowing>\n${input.shadowing ? `[${input.shadowing.id}] ${input.shadowing.text}` : ""}\n</shadowing>`,
    `<history>\n${input.history.map(historyTurn).join("\n\n")}\n</history>`,
    pageBlock(input.page),
    `<from_practice>${input.fromPractice ? JSON.stringify(input.fromPractice).replaceAll("<", "\\u003c") : ""}</from_practice>`,
    `<message>${input.message}</message>`,
  ].join("\n")

export const reviewOnPage = <T>(place: Place, review: T | null) => (place.kind === "review" ? review : null)

const DAY_MS = 86_400_000
const DAY_SLACK_MS = 2 * 3_600_000

interface ChatDay {
  place: Place
  dayStart: Date
  dayEnd: Date
}

export type ChatRequest =
  | ({ action: "read" } & ChatDay)
  | ({
      action: "send"
      id: string
      text: string
      page: PageRequest | null
      fromPractice: FromPractice | null
    } & ChatDay)

const parseDay = (raw: Record<string, unknown>): ChatDay | null => {
  const dayStart = typeof raw.dayStart === "string" ? new Date(raw.dayStart) : null
  const dayEnd = typeof raw.dayEnd === "string" ? new Date(raw.dayEnd) : null
  if (!dayStart || !dayEnd || Number.isNaN(dayStart.getTime()) || Number.isNaN(dayEnd.getTime())) return null
  const place = parsePlace(raw.place, dayOfStart(dayStart))
  if (!place) return null
  if (Math.abs(dayEnd.getTime() - dayStart.getTime() - DAY_MS) > DAY_SLACK_MS) return null
  return { place, dayStart, dayEnd }
}

export const parseChatRequest = (body: unknown): ChatRequest | null => {
  if (typeof body !== "object" || body === null) return null
  const raw = body as Record<string, unknown>
  if (raw.action !== "read" && raw.action !== "send") return null
  const day = parseDay(raw)
  if (!day) return null
  if (raw.action === "read") return { action: "read", ...day }
  const text = boundedText(raw.text, MAX_QUESTION_LENGTH)
  const id = raw.id === undefined ? crypto.randomUUID() : askId(raw.id)
  if (!text || !id) return null
  return {
    action: "send",
    id,
    text,
    ...day,
    page: pageFits(day.place, parsePageRequest(raw.page)),
    fromPractice: parseFromPractice(raw.fromPractice),
  }
}

type ChatStopRequest = { id: string; text: string } & ({ place: Place } | { sessionId: string })

export const parseChatStopRequest = (body: unknown): ChatStopRequest | null => {
  if (typeof body !== "object" || body === null) return null
  const raw = body as Record<string, unknown>
  const id = askId(raw.id)
  if (!id || typeof raw.text !== "string" || raw.text.length > MAX_STOPPED_LENGTH) return null
  if (raw.sessionId !== undefined) {
    const sessionId = idOf(raw.sessionId)
    return sessionId === null ? null : { id, text: raw.text, sessionId }
  }
  const day = parseDay(raw)
  return day && { id, text: raw.text, place: day.place }
}
