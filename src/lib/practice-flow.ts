import { bareExpression } from "../../shared/expression-label.ts"
import { isRecord } from "../../shared/guards.ts"
import { FILL_OPTIONS, placeAnswer } from "../../shared/practice-options.ts"
import { spanIndex } from "../../shared/review.ts"
import { type Weakness, isWeakness } from "../../shared/weakness.ts"
import { gradeCloze } from "./cloze"
import type { PractiseRow } from "./mentor-overview"
import { MAX_QUESTION_LENGTH, askId } from "./sentence-analysis"
import { MAX_ID_LENGTH } from "./units-payload"
import { stringHash } from "./warm-copy"

export interface MeaningQuestion {
  id: string
  type: "meaning"
  sentence: string
  slug: string
  span: string
  options: string[]
  answer: number
  whyWrong: (string | null)[]
}

export interface ClozeQuestion {
  id: string
  type: "cloze"
  sentence: string
  slug: string
  span: string
  forms: string[]
  hintZh: string | null
  whyWrong: string
}

export interface ContrastQuestion extends Omit<MeaningQuestion, "type"> {
  type: "contrast"
}

interface FillQuestion extends Omit<MeaningQuestion, "type"> {
  type: "fill"
}

export type LessonQuestion = MeaningQuestion | ClozeQuestion | ContrastQuestion | FillQuestion

export type ChoiceQuestion = MeaningQuestion | ContrastQuestion | FillQuestion

export const isChoice = <T extends { type: string }>(question: T): question is Extract<T, { options: string[] }> =>
  question.type === "meaning" || question.type === "contrast" || question.type === "fill"

export interface LessonIntro {
  expression: string
  weakness: Weakness | null
  noteZh: string
}

export interface LessonExample {
  sentence: string
  slug: string
  noteZh: string | null
}

export interface LessonBody {
  whyZh: string | null
  intro: LessonIntro | null
  examples: LessonExample[]
  questions: LessonQuestion[]
}

export type PublicQuestion =
  | { lessonId: string; id: string; type: "meaning"; sentence: string; slug: string; span: string; options: string[] }
  | { lessonId: string; id: string; type: "cloze"; before: string; after: string; slug: string; hintZh: string | null }
  | {
      lessonId: string
      id: string
      type: "contrast" | "fill"
      before: string
      after: string
      slug: string
      options: string[]
    }

export interface PracticeAnswer {
  choice: number | null
  text: string | null
}

export interface Graded {
  correct: boolean
  choice: number | null
  replyZh: string | null
}

export const MAX_ANSWER_WORDS = 5
export const MAX_ANSWER_CHARS = 30
export const NEXT_ITEM_COUNT = 2

const fold = (text: string) =>
  text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[\s\p{P}]+/gu, "")

const isText = (value: unknown): value is string => typeof value === "string" && value.trim() !== ""

const textOrNull = (value: unknown) => (isText(value) ? value : null)

const isStringList = (value: unknown): value is string[] => Array.isArray(value) && value.every(isText)

const bareOptions = (options: string[]) => {
  const bare = options.map(bareExpression)
  return new Set(bare.map(fold)).size === bare.length ? bare : options
}

const parseQuestion = (value: unknown): LessonQuestion | null => {
  if (!isRecord(value)) return null
  const { id, type, sentence, slug, span } = value
  if (!isText(id) || !isText(sentence) || !isText(slug) || !isText(span) || spanIndex(sentence, span) === -1)
    return null
  if (type === "meaning" || type === "contrast" || type === "fill") {
    const { options, answer, whyWrong } = value
    if (!isStringList(options) || options.length < 2 || new Set(options).size !== options.length) return null
    if (type === "contrast" && options.length !== 2) return null
    if (typeof answer !== "number" || !Number.isInteger(answer) || answer < 0 || answer >= options.length) return null
    const notes = Array.isArray(whyWrong) ? options.map((_, i) => textOrNull(whyWrong[i])) : options.map(() => null)
    return {
      id,
      type,
      sentence,
      slug,
      span,
      options: type === "meaning" ? options : bareOptions(options),
      answer,
      whyWrong: notes,
    }
  }
  if (type === "cloze") {
    const forms = isStringList(value.forms) ? value.forms : [span]
    return {
      id,
      type,
      sentence,
      slug,
      span,
      forms,
      hintZh: textOrNull(value.hintZh),
      whyWrong: textOrNull(value.whyWrong) ?? "",
    }
  }
  return null
}

export const parseLessonBody = (value: unknown): LessonBody | null => {
  if (!isRecord(value) || !Array.isArray(value.questions)) return null
  const examples = Array.isArray(value.examples)
    ? value.examples.flatMap(example =>
        isRecord(example) && isText(example.sentence) && isText(example.slug)
          ? [{ sentence: example.sentence, slug: example.slug, noteZh: textOrNull(example.noteZh) }]
          : [],
      )
    : []
  const questions = value.questions.flatMap(question => {
    const parsed = parseQuestion(question)
    return parsed ? [parsed] : []
  })
  const ids = new Set(questions.map(question => question.id))
  if (ids.size !== questions.length) return null
  const intro =
    isRecord(value.intro) && isText(value.intro.expression) && isText(value.intro.noteZh)
      ? {
          expression: value.intro.expression,
          weakness: isWeakness(value.intro.weakness) ? value.intro.weakness : null,
          noteZh: value.intro.noteZh,
        }
      : null
  return { whyZh: textOrNull(value.whyZh), intro, examples, questions }
}

export const publicQuestion = (lessonId: string, question: LessonQuestion): PublicQuestion => {
  if (question.type === "meaning") {
    const { id, type, sentence, slug, span, options } = question
    return { lessonId, id, type, sentence, slug, span, options }
  }
  const at = spanIndex(question.sentence, question.span)
  const blank = {
    lessonId,
    id: question.id,
    before: question.sentence.slice(0, at),
    after: question.sentence.slice(at + question.span.length),
    slug: question.slug,
  }
  if (question.type === "contrast" || question.type === "fill")
    return { ...blank, type: question.type, options: question.options }
  return { ...blank, type: "cloze", hintZh: question.hintZh }
}

const clozeLabel = (question: ClozeQuestion) =>
  [question.span, ...question.forms]
    .map(bareExpression)
    .reduce((shortest, form) => (form.length < shortest.length ? form : shortest))

const lessonLabels = (body: LessonBody) => {
  if (body.intro) return [bareExpression(body.intro.expression)]
  return body.questions.flatMap(question => (question.type === "cloze" ? [clozeLabel(question)] : []))
}

const mixed = (hash: number) => {
  let h = hash ^ (hash >>> 16)
  h = Math.imul(h, 0x85ebca6b)
  h ^= h >>> 13
  h = Math.imul(h, 0xc2b2ae35)
  return (h ^ (h >>> 16)) >>> 0
}

const fillFromCloze = (question: ClozeQuestion, lessonId: string, label: string, pool: readonly string[]) => {
  const seen = new Set([fold(label)])
  const distractors = pool.filter(option => {
    const key = fold(option)
    if (key === "" || seen.has(key)) return false
    seen.add(key)
    return true
  })
  const kept = distractors.slice(0, FILL_OPTIONS - 1)
  if (kept.length === 0) return question
  const note = question.whyWrong || null
  const placed = placeAnswer(
    label,
    kept.map(text => ({ text, whyWrong: note })),
    mixed(stringHash(`${lessonId}:${question.id}`)) % (kept.length + 1),
  )
  const { id, sentence, slug, span } = question
  return { id, type: "fill", sentence, slug, span, ...placed } satisfies FillQuestion
}

export const withFills = (body: LessonBody, lessonId: string, siblings: readonly LessonBody[]): LessonBody => {
  if (!body.questions.some(question => question.type === "cloze")) return body
  const confused = body.questions.flatMap(question =>
    question.type === "contrast" ? [question.options[question.answer]] : [],
  )
  const own = lessonLabels(body)
  const others = siblings.flatMap(lessonLabels)
  return {
    ...body,
    questions: body.questions.map(question => {
      if (question.type !== "cloze") return question
      const label = body.intro ? own[0] : clozeLabel(question)
      return fillFromCloze(question, lessonId, label, [...confused, ...own, ...others])
    }),
  }
}

export const nextQuestion = (body: LessonBody, answered: ReadonlySet<string>) =>
  body.questions.find(question => !answered.has(question.id)) ?? null

export const readChoice = (text: string, options: readonly string[]): number | null => {
  const trimmed = text.trim()
  const digit = /^([1-9])[.)、]?$/.exec(trimmed)
  if (digit) {
    const index = Number(digit[1]) - 1
    return index < options.length ? index : null
  }
  const letter = /^([a-z])[.)、]?$/i.exec(trimmed)
  if (letter) {
    const index = letter[1].toLowerCase().charCodeAt(0) - 97
    return index < options.length ? index : null
  }
  const folded = fold(trimmed)
  if (folded === "") return null
  const index = options.findIndex(option => fold(option) === folded)
  return index === -1 ? null : index
}

const LATIN = /[a-z]/i

export const isAnswerAttempt = (text: string, question: Pick<PublicQuestion, "type"> & { options?: string[] }) => {
  const trimmed = text.trim()
  if (trimmed === "" || /[?？]/.test(trimmed)) return false
  if (trimmed.length > MAX_ANSWER_CHARS || trimmed.split(/\s+/).length > MAX_ANSWER_WORDS) return false
  if (question.options && readChoice(trimmed, question.options) !== null) return true
  return LATIN.test(trimmed)
}

export const gradePractice = (question: LessonQuestion, answer: PracticeAnswer): Graded => {
  if (isChoice(question)) {
    const choice = answer.choice ?? (answer.text === null ? null : readChoice(answer.text, question.options))
    const correct = choice === question.answer
    if (correct) return { correct, choice, replyZh: null }
    const note = choice === null ? null : question.whyWrong[choice]
    return { correct, choice, replyZh: note ?? question.whyWrong.find(text => text !== null) ?? null }
  }
  const blank = [{ text: question.span, blank: true as const, index: 0 }]
  const { outcome } = gradeCloze([answer.text ?? ""], blank, question.forms)
  const correct = outcome !== "wrong"
  return { correct, choice: null, replyZh: correct ? null : question.whyWrong || null }
}

export const draftPracticeReply = (partial: unknown): string => {
  const reply = partial as { out_of_scope?: unknown; reply_zh?: unknown } | null
  return reply?.out_of_scope === false && typeof reply.reply_zh === "string" ? reply.reply_zh : ""
}

export const parsePracticeAnswer = (value: unknown): PracticeAnswer | null => {
  if (!isRecord(value)) return null
  const choice = value.choice
  const text = value.text
  if (
    choice !== undefined &&
    choice !== null &&
    (typeof choice !== "number" || !Number.isInteger(choice) || choice < 0)
  )
    return null
  if (text !== undefined && text !== null && typeof text !== "string") return null
  const parsed = {
    choice: typeof choice === "number" ? choice : null,
    text: typeof text === "string" ? text.trim() : null,
  }
  if (parsed.choice === null && !parsed.text) return null
  return parsed
}

export const MAX_ITEM_LENGTH = 300

export type PracticeRequest =
  | { action: "start"; overviewId: string; profileId: string }
  | { action: "item"; sessionId: string; overviewId: string; profileId: string }
  | { action: "answer"; sessionId: string; lessonId: string; questionId: string; answer: PracticeAnswer }
  | {
      action: "ask"
      id: string
      sessionId: string
      item: string
      lessonId: string | null
      questionId: string | null
      text: string
    }
  | { action: "end"; sessionId: string }

export const idOf = (value: unknown) =>
  typeof value === "string" && value !== "" && value.length <= MAX_ID_LENGTH ? value : null

export const boundedText = (value: unknown, max: number) => {
  if (typeof value !== "string") return null
  const trimmed = value.trim()
  return trimmed === "" || trimmed.length > max ? null : trimmed
}

export const parsePracticeRequest = (body: unknown): PracticeRequest | null => {
  if (!isRecord(body)) return null
  const overviewId = idOf(body.overviewId)
  const profileId = idOf(body.profileId)
  const sessionId = idOf(body.sessionId)
  switch (body.action) {
    case "start":
      return overviewId && profileId ? { action: "start", overviewId, profileId } : null
    case "item":
      return sessionId && overviewId && profileId ? { action: "item", sessionId, overviewId, profileId } : null
    case "answer": {
      const lessonId = idOf(body.lessonId)
      const questionId = idOf(body.questionId)
      const answer = parsePracticeAnswer(body.answer)
      return sessionId && lessonId && questionId && answer
        ? { action: "answer", sessionId, lessonId, questionId, answer }
        : null
    }
    case "ask": {
      const item = boundedText(body.item, MAX_ITEM_LENGTH)
      const text = boundedText(body.text, MAX_QUESTION_LENGTH)
      const lessonId = body.lessonId === null ? null : idOf(body.lessonId)
      const questionId = body.questionId === null ? null : idOf(body.questionId)
      const id = askId(body.id)
      if (!sessionId || !item || !text || !id) return null
      if ((body.lessonId !== null && !lessonId) || (body.questionId !== null && !questionId)) return null
      return { action: "ask", id, sessionId, item, lessonId, questionId, text }
    }
    case "end":
      return sessionId ? { action: "end", sessionId } : null
    default:
      return null
  }
}

export const rowLabel = (row: PractiseRow) => (row.kind === "pattern" ? row.note : row.expression)

export const nextItems = (rows: readonly PractiseRow[], current: string, finished: ReadonlySet<string>) => {
  const at = rows.findIndex(row => row.profileId === current)
  const ordered = at === -1 ? rows : [...rows.slice(at + 1), ...rows.slice(0, at)]
  return ordered
    .filter(row => row.profileId !== current && !row.done && !finished.has(row.profileId))
    .slice(0, NEXT_ITEM_COUNT)
}
