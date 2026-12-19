import { randomInt } from "node:crypto"

import { bareExpression } from "../../shared/expression-label.ts"
import { FILL_OPTIONS, placeAnswer } from "../../shared/practice-options.ts"
import { spanIndex } from "../../shared/review.ts"

export const QUESTIONS_MAX = 4
export const QUESTIONS_MIN = 2
export const OPTIONS = { min: 3, max: FILL_OPTIONS }
export const CONTEXT_EPISODES = 3

export interface PracticeQuestion {
  id: string
  type: string
  sentence: string
  slug: string
  span: string
  options: string[]
  answer: number
  whyWrong: (string | null)[]
}

const TEXT_SOURCES = new Set(["misread", "literal", "near", "confused"])

const text = value => (typeof value === "string" ? value.trim() : "")

const fold = value => value.replace(/\s+/g, "").toLowerCase()

const meaningQuestion = (raw, sentence, { id, needsMisread, pick }) => {
  const correct = sentence.savedSense ?? sentence.senses.find(sense => sense.id === raw.sense) ?? null
  if (!correct) return { problem: `${id}: no known sense fits “${sentence.span}” here` }
  const distractors: { source: string; text: string; whyWrong: string }[] = []
  for (const item of Array.isArray(raw.distractors) ? raw.distractors : []) {
    const whyWrong = text(item.why_wrong_zh)
    if (!whyWrong) return { problem: `${id}: a wrong option has no explanation` }
    if (item.source === "sense") {
      const sense = sentence.senses.find(candidate => candidate.id === item.sense)
      if (!sense || sense.id === correct.id) return { problem: `${id}: wrong option names sense ${item.sense}` }
      distractors.push({ source: "sense", text: sense.zh, whyWrong })
    } else if (TEXT_SOURCES.has(item.source)) {
      const option = text(item.text_zh)
      if (!option) return { problem: `${id}: a ${item.source} option is empty` }
      distractors.push({ source: item.source, text: option, whyWrong })
    } else return { problem: `${id}: unknown option source ${item.source}` }
  }
  const kept = distractors.slice(0, OPTIONS.max - 1)
  if (kept.length + 1 < OPTIONS.min) return { problem: `${id}: fewer than ${OPTIONS.min} options` }
  if (needsMisread && !kept.some(item => item.source === "misread"))
    return { problem: `${id}: no option carries the learner's own misreading` }
  const texts = [correct.zh, ...kept.map(item => item.text)]
  if (new Set(texts.map(fold)).size !== texts.length) return { problem: `${id}: two options say the same thing` }
  return {
    question: {
      id,
      type: "meaning",
      sentence: sentence.text,
      slug: sentence.slug,
      span: sentence.span,
      ...placeAnswer(correct.zh, kept, pick(kept.length + 1)),
    },
    sources: kept.map(item => item.source),
  }
}

const contrastQuestion = (raw, sentence, { id, display, confusedWith, pick }) => {
  if (!display || !confusedWith) return { problem: `${id}: a contrast needs the expression it was confused with` }
  const whyWrong = text(raw.why_wrong_zh)
  if (!whyWrong) return { problem: `${id}: no explanation for the wrong choice` }
  const [practised, confused] = [bareExpression(display), bareExpression(confusedWith)]
  if (fold(practised) === fold(confused)) return { problem: `${id}: both choices read the same` }
  return {
    question: {
      id,
      type: "contrast",
      sentence: sentence.text,
      slug: sentence.slug,
      span: sentence.span,
      ...placeAnswer(confused, [{ text: practised, whyWrong }], pick(2)),
    },
    sources: [],
  }
}

const fillQuestion = (raw, sentence, { id, display, pick }) => {
  if (!display) return { problem: `${id}: a fill needs the expression's name` }
  if (spanIndex(sentence.text, sentence.span) === -1)
    return { problem: `${id}: “${sentence.span}” is not a whole word in its sentence` }
  if (!sentence.savedSense && sentence.senses.length > 0 && !sentence.senses.some(sense => sense.id === raw.sense))
    return { problem: `${id}: no known sense fits “${sentence.span}” here` }
  const practised = bareExpression(display)
  const distractors: { text: string; whyWrong: string }[] = []
  for (const item of Array.isArray(raw.distractors) ? raw.distractors : []) {
    const option = bareExpression(text(item.text_en))
    const whyWrong = text(item.why_wrong_zh)
    if (!option) return { problem: `${id}: a wrong expression is empty` }
    if (!whyWrong) return { problem: `${id}: a wrong expression has no explanation` }
    distractors.push({ text: option, whyWrong })
  }
  const kept = distractors.slice(0, FILL_OPTIONS - 1)
  if (kept.length < FILL_OPTIONS - 1) return { problem: `${id}: fewer than ${FILL_OPTIONS} expressions to pick from` }
  const texts = [practised, ...kept.map(item => item.text)]
  if (new Set(texts.map(fold)).size !== texts.length) return { problem: `${id}: two expressions read the same` }
  return {
    question: {
      id,
      type: "fill",
      sentence: sentence.text,
      slug: sentence.slug,
      span: sentence.span,
      ...placeAnswer(practised, kept, pick(kept.length + 1)),
    },
    sources: [],
  }
}

export interface Sense {
  id: string
  senseNo: number
  zh: string | null
}

export interface PracticeSentence {
  slug: string
  text: string
  span: string
  senses: Sense[]
  savedSense: Sense | null
  contrast?: boolean
}

interface AssembleOptions {
  sentences: Map<string, PracticeSentence>
  needsMisread?: boolean
  display?: string | null
  confusedWith?: string | null
  pick?: (max: number) => number
}

export const assembleQuestions = (
  rawQuestions,
  { sentences, needsMisread, display = null, confusedWith = null, pick = randomInt }: AssembleOptions,
) => {
  const questions: PracticeQuestion[] = []
  const sources: string[][] = []
  const problems: string[] = []
  const used = new Set<string>()
  for (const raw of Array.isArray(rawQuestions) ? rawQuestions : []) {
    if (questions.length >= QUESTIONS_MAX) break
    const sentence = sentences.get(raw.sentence)
    const id = `q${questions.length + 1}`
    if (!sentence) {
      problems.push(`${id}: unknown sentence ${raw.sentence}`)
      continue
    }
    const key = `${raw.type}\u0000${raw.sentence}`
    if (used.has(key)) {
      problems.push(`${id}: ${raw.sentence} asked twice the same way`)
      continue
    }
    const built: { problem?: string; question?: PracticeQuestion; sources?: string[] } =
      Boolean(sentence.contrast) !== (raw.type === "contrast")
        ? {
            problem: sentence.contrast
              ? `${id}: ${raw.sentence} holds the confused expression, not the practised one`
              : `${id}: a contrast on ${raw.sentence}, which does not hold the confused expression`,
          }
        : raw.type === "meaning"
          ? meaningQuestion(raw, sentence, { id, needsMisread, pick })
          : raw.type === "fill"
            ? fillQuestion(raw, sentence, { id, display, pick })
            : raw.type === "contrast"
              ? contrastQuestion(raw, sentence, { id, display, confusedWith, pick })
              : { problem: `${id}: unknown type ${raw.type}` }
    if (built.problem) problems.push(built.problem)
    else {
      used.add(key)
      questions.push(built.question!)
      sources.push(built.sources ?? [])
    }
  }
  return { questions, sources, problems }
}

export const fitsWeakness = (questions, { weakness, contrastLines = 0, episodes = CONTEXT_EPISODES }) => {
  const has = source => questions.some(question => (question.sources ?? []).includes(source))
  const types = new Set(questions.map(question => question.type))
  if (weakness === "literal") return has("literal") ? null : "no question offers the literal reading"
  if (weakness === "nuance") return has("near") ? null : "no question offers a near meaning that misses the tone"
  if (weakness === "confusion")
    return contrastLines > 0
      ? types.has("contrast")
        ? null
        : "no contrast question though the library has a line"
      : has("confused")
        ? null
        : "no question offers the confused expression's meaning"
  if (weakness === "usage") return types.size === 1 && types.has("fill") ? null : "not every question is a fill-in"
  if (weakness === "not_remembered")
    return types.has("meaning") && types.has("fill") ? null : "not both a meaning and a fill-in question"
  if (weakness === "context") {
    const need = Math.min(CONTEXT_EPISODES, episodes)
    const spread = new Set(questions.map(question => question.slug)).size
    return spread >= need ? null : `lines from ${spread} episode(s), not ${need} episodes`
  }
  return null
}

export const checkQuestion = question => {
  if (spanIndex(question.sentence, question.span) === -1) return "span not a whole word in its sentence"
  const { options, answer, whyWrong } = question
  const [min, max] = question.type === "contrast" ? [2, 2] : [OPTIONS.min, OPTIONS.max]
  if (options.length < min || options.length > max) return "option count"
  if (new Set(options.map(fold)).size !== options.length) return "options repeat"
  if (!Number.isInteger(answer) || answer < 0 || answer >= options.length) return "answer out of range"
  if (whyWrong.length !== options.length) return "explanations misaligned"
  if (whyWrong.some((note, i) => (i === answer ? note !== null : !note))) return "a wrong option lacks its explanation"
  return null
}
