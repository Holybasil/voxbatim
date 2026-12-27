import { describe, expect, it } from "vitest"

import type { PractiseRow } from "./mentor-overview"
import { parsePartialJson } from "./partial-json"
import {
  type LessonBody,
  draftPracticeReply,
  gradePractice,
  isAnswerAttempt,
  nextItems,
  nextQuestion,
  parseLessonBody,
  parsePracticeRequest,
  publicQuestion,
  readChoice,
  withFills,
} from "./practice-flow"

const meaning = {
  id: "q1",
  type: "meaning",
  sentence: "Honestly, I’d argue the opposite — ship the small model first.",
  slug: "muse",
  span: "I’d argue",
  options: ["我们会为此争吵", "我倒觉得正相反", "我要证明它是错的"],
  answer: 1,
  whyWrong: ["不是哦，argue 在这里不是吵架。", null, "这里不是要证明什么。"],
}

const cloze = {
  id: "q2",
  type: "cloze",
  sentence: "To be fair, nobody expected it to ship that fast.",
  slug: "effect",
  span: "To be fair",
  forms: ["to be fair"],
  hintZh: "说句公道话",
  whyWrong: "to be fair 是先让一步。",
}

const body = (): LessonBody =>
  parseLessonBody({
    whyZh: "先说为什么老错。",
    examples: [{ sentence: "To be fair, the docs were bad.", slug: "effect" }, { sentence: 3 }],
    questions: [meaning, cloze],
  })!

const contrast = {
  id: "q3",
  type: "contrast",
  sentence: "We had to put off the launch until spring.",
  slug: "muse",
  span: "put off",
  options: ["put off", "put up with"],
  answer: 0,
  whyWrong: [null, "put up with 是忍受，这里是推迟。"],
}

describe("contrast questions", () => {
  it("reads one with exactly two choices and refuses more", () => {
    expect(parseLessonBody({ questions: [contrast] })?.questions).toHaveLength(1)
    expect(parseLessonBody({ questions: [{ ...contrast, options: ["a", "b", "c"] }] })?.questions).toEqual([])
  })

  it("shows the sentence with a blank and the two choices, never which one was saved", () => {
    const question = parseLessonBody({ questions: [contrast] })!.questions[0]
    expect(publicQuestion("l1", question)).toEqual({
      lessonId: "l1",
      id: "q3",
      type: "contrast",
      before: "We had to ",
      after: " the launch until spring.",
      slug: "muse",
      options: ["put off", "put up with"],
    })
  })

  it("grades by the choice's position, also from typed text", () => {
    const question = parseLessonBody({ questions: [contrast] })!.questions[0]
    expect(gradePractice(question, { choice: 0, text: null })).toEqual({ correct: true, choice: 0, replyZh: null })
    expect(gradePractice(question, { choice: null, text: "put up with" })).toEqual({
      correct: false,
      choice: 1,
      replyZh: "put up with 是忍受，这里是推迟。",
    })
  })
})

describe("contrast options", () => {
  it("drop the sth and sb placeholders, old lessons included", () => {
    const old = { ...contrast, options: ["pull off sth", "put off"], answer: 1, whyWrong: ["这里是推迟。", null] }
    expect((parseLessonBody({ questions: [old] })!.questions[0] as { options: string[] }).options).toEqual([
      "pull off",
      "put off",
    ])
  })
})

const pullOffCloze = {
  id: "q4",
  type: "cloze",
  sentence: "Not that we all have the ability to pull off what her name grants her.",
  slug: "brand",
  span: "pull off",
  forms: ["pull off", "pulls off", "pulled off", "pull off sth"],
  hintZh: "成功做到",
  whyWrong: "注意 the ability to 后面要的是做成一件难事。",
}

const pullOffContrast = {
  ...contrast,
  id: "q3",
  sentence: "Do you think it's better to put off getting started?",
  span: "put off",
  options: ["pull off sth", "put off"],
  answer: 1,
  whyWrong: ["这里是推迟。", null],
}

const sibling = (expression: string) =>
  parseLessonBody({ intro: { expression, weakness: "confusion", noteZh: "评语。" }, questions: [] })!

describe("withFills", () => {
  const lesson = () =>
    parseLessonBody({
      intro: { expression: "pull off sth", weakness: "confusion", noteZh: "和 put off 混了。" },
      questions: [pullOffContrast, pullOffCloze],
    })!
  const siblings = [sibling("saturate sth"), sibling("allude to sth"), sibling("take sth on"), sibling("pull off sth")]

  it("turns a typed fill-in into picking the expression for the blank, the confused one first among four", () => {
    const filled = withFills(lesson(), "lesson-1", siblings).questions[1]
    expect(filled.type).toBe("fill")
    if (filled.type !== "fill") return
    expect([...filled.options].sort()).toEqual(["allude to", "pull off", "put off", "saturate"])
    expect(filled.options[filled.answer]).toBe("pull off")
    expect(filled.whyWrong.filter(note => note === null)).toHaveLength(1)
    expect(filled.whyWrong.filter(note => note === pullOffCloze.whyWrong)).toHaveLength(3)
  })

  it("shows a blank and the options, and grades by position", () => {
    const filled = withFills(lesson(), "lesson-1", siblings).questions[1]
    if (filled.type !== "fill") throw new Error("not converted")
    expect(publicQuestion("lesson-1", filled)).toEqual({
      lessonId: "lesson-1",
      id: "q4",
      type: "fill",
      before: "Not that we all have the ability to ",
      after: " what her name grants her.",
      slug: "brand",
      options: filled.options,
    })
    expect(gradePractice(filled, { choice: filled.answer, text: null }).correct).toBe(true)
    const wrong = (filled.answer + 1) % filled.options.length
    expect(gradePractice(filled, { choice: wrong, text: null }).replyZh).toBe(pullOffCloze.whyWrong)
  })

  it("names the answer by its shortest bare form when the lesson has no intro", () => {
    const old = parseLessonBody({
      questions: [{ ...pullOffCloze, forms: ["pulled off", "pull off sth", "pulls off"] }],
    })!
    const filled = withFills(old, "lesson-2", siblings).questions[0]
    if (filled.type !== "fill") throw new Error("not converted")
    expect(filled.options[filled.answer]).toBe("pull off")
  })

  it("does not move the answer one place along from question to question", () => {
    const steps = new Set(
      Array.from({ length: 20 }, (_, n) => {
        const fills = parseLessonBody({
          questions: ["q1", "q2"].map(id => ({ ...pullOffCloze, id })),
        })!
        const [first, second] = withFills(fills, `lesson-${n}`, siblings).questions
        if (first.type !== "fill" || second.type !== "fill") throw new Error("not converted")
        return (second.answer - first.answer + 4) % 4
      }),
    )
    expect(steps.size).toBeGreaterThan(1)
  })

  it("keeps the typed fill-in when there is nothing to offer beside it", () => {
    const alone = parseLessonBody({ questions: [pullOffCloze] })!
    expect(withFills(alone, "lesson-3", []).questions[0].type).toBe("cloze")
  })
})

describe("lesson intro", () => {
  it("reads the expression, its weakness and the note, and nothing from a broken one", () => {
    const intro = { expression: "put off", weakness: "confusion", noteZh: "和 put up with 混了。" }
    expect(parseLessonBody({ intro, questions: [] })?.intro).toEqual(intro)
    expect(parseLessonBody({ intro: { ...intro, weakness: "pattern" }, questions: [] })?.intro?.weakness).toBeNull()
    expect(parseLessonBody({ intro: { expression: "put off" }, questions: [] })?.intro).toBeNull()
  })
})

describe("parseLessonBody", () => {
  it("keeps well-formed questions and drops malformed examples", () => {
    const parsed = body()
    expect(parsed.questions.map(question => question.id)).toEqual(["q1", "q2"])
    expect(parsed.examples).toEqual([{ sentence: "To be fair, the docs were bad.", slug: "effect", noteZh: null }])
  })

  it("drops a meaning question whose answer is out of range or whose options repeat", () => {
    const parsed = parseLessonBody({
      questions: [
        { ...meaning, answer: 3 },
        { ...meaning, id: "q3", options: ["a", "a"] },
      ],
    })
    expect(parsed?.questions).toEqual([])
  })

  it("drops a question whose span is not in its sentence", () => {
    expect(parseLessonBody({ questions: [{ ...cloze, span: "to be honest" }] })?.questions).toEqual([])
  })

  it("refuses duplicate question ids", () => {
    expect(parseLessonBody({ questions: [meaning, { ...cloze, id: "q1" }] })).toBeNull()
  })
})

describe("publicQuestion", () => {
  it("never sends the answer of a meaning question", () => {
    const question = publicQuestion("l1", body().questions[0])
    expect(question).not.toHaveProperty("answer")
    expect(question).not.toHaveProperty("whyWrong")
  })

  it("blanks the whole span of a fill-in", () => {
    expect(publicQuestion("l1", body().questions[1])).toEqual({
      lessonId: "l1",
      id: "q2",
      type: "cloze",
      before: "",
      after: ", nobody expected it to ship that fast.",
      slug: "effect",
      hintZh: "说句公道话",
    })
  })
})

describe("nextQuestion", () => {
  it("returns the first unanswered question, or null when all are answered", () => {
    expect(nextQuestion(body(), new Set())?.id).toBe("q1")
    expect(nextQuestion(body(), new Set(["q1"]))?.id).toBe("q2")
    expect(nextQuestion(body(), new Set(["q1", "q2"]))).toBeNull()
  })
})

describe("isAnswerAttempt", () => {
  const choose = { type: "meaning" as const, options: meaning.options }
  const fill = { type: "cloze" as const }

  it("treats a short line without a question mark as an answer", () => {
    expect(isAnswerAttempt("to be fair", fill)).toBe(true)
    expect(isAnswerAttempt("2", choose)).toBe(true)
    expect(isAnswerAttempt("我倒觉得正相反", choose)).toBe(true)
  })

  it("treats Chinese that is not one of the options as a question, even without a question mark", () => {
    expect(isAnswerAttempt("这里为什么不是这个意思", choose)).toBe(false)
    expect(isAnswerAttempt("没听懂", fill)).toBe(false)
  })

  it("treats a question or a longer message as not an answer", () => {
    expect(isAnswerAttempt("to be fair 和 honestly 有什么区别？", fill)).toBe(false)
    expect(isAnswerAttempt("why is it fair?", fill)).toBe(false)
    expect(isAnswerAttempt("I think it means something like being honest here", fill)).toBe(false)
    expect(isAnswerAttempt("   ", fill)).toBe(false)
  })
})

describe("readChoice", () => {
  const options = meaning.options

  it("reads a number, a letter or the option's text", () => {
    expect(readChoice("2", options)).toBe(1)
    expect(readChoice("B", options)).toBe(1)
    expect(readChoice("c.", options)).toBe(2)
    expect(readChoice(" 我倒觉得正相反。", options)).toBe(1)
  })

  it("returns null for anything else", () => {
    expect(readChoice("4", options)).toBeNull()
    expect(readChoice("d", options)).toBeNull()
    expect(readChoice("争吵", options)).toBeNull()
  })
})

describe("gradePractice", () => {
  const [meaningQuestion, clozeQuestion] = body().questions

  it("grades a meaning question by choice or by typed text", () => {
    expect(gradePractice(meaningQuestion, { choice: 1, text: null })).toEqual({
      correct: true,
      choice: 1,
      replyZh: null,
    })
    expect(gradePractice(meaningQuestion, { choice: null, text: "b" }).correct).toBe(true)
    expect(gradePractice(meaningQuestion, { choice: 0, text: null })).toEqual({
      correct: false,
      choice: 0,
      replyZh: "不是哦，argue 在这里不是吵架。",
    })
  })

  it("counts an unrecognised typed answer as wrong and still explains", () => {
    expect(gradePractice(meaningQuestion, { choice: null, text: "不知道" })).toEqual({
      correct: false,
      choice: null,
      replyZh: "不是哦，argue 在这里不是吵架。",
    })
  })

  it("grades a fill-in like review does, typos included", () => {
    expect(gradePractice(clozeQuestion, { choice: null, text: "to be fair" }).correct).toBe(true)
    expect(gradePractice(clozeQuestion, { choice: null, text: "to be faer" }).correct).toBe(true)
    expect(gradePractice(clozeQuestion, { choice: null, text: "to be honest" })).toEqual({
      correct: false,
      choice: null,
      replyZh: "to be fair 是先让一步。",
    })
  })
})

describe("nextItems", () => {
  const row = (profileId: string): PractiseRow => ({
    profileId,
    kind: "expression",
    expression: profileId,
    tier: "shaky",
    weakness: null,
    reasons: [],
    done: false,
  })
  const rows = ["a", "b", "c", "d"].map(row)

  it("offers the two items after the current one, wrapping round", () => {
    expect(nextItems(rows, "b", new Set()).map(item => item.profileId)).toEqual(["c", "d"])
    expect(nextItems(rows, "d", new Set()).map(item => item.profileId)).toEqual(["a", "b"])
  })

  it("skips items finished in this session", () => {
    expect(nextItems(rows, "a", new Set(["a", "b"])).map(item => item.profileId)).toEqual(["c", "d"])
    expect(nextItems(rows, "a", new Set(["b", "c", "d"]))).toEqual([])
  })

  it("skips items already done before this session", () => {
    const stored = rows.map(item => (item.profileId === "c" ? { ...item, done: true } : item))
    expect(nextItems(stored, "a", new Set()).map(item => item.profileId)).toEqual(["b", "d"])
  })
})

describe("draftPracticeReply", () => {
  const drafted = (text: string) => draftPracticeReply(parsePartialJson(text))

  it("shows words only once the reply is known to be about the practice", () => {
    expect(drafted('{"out_of_sc')).toBe("")
    expect(drafted('{"out_of_scope":fal')).toBe("")
    expect(drafted('{"out_of_scope":false,"reply_zh":"可以')).toBe("可以")
    expect(drafted('{"out_of_scope":true,"reply_zh":"天气')).toBe("")
  })
})

describe("parsePracticeRequest", () => {
  it("accepts each action with its fields", () => {
    expect(parsePracticeRequest({ action: "start", overviewId: "o", profileId: "p" })).toEqual({
      action: "start",
      overviewId: "o",
      profileId: "p",
    })
    expect(
      parsePracticeRequest({
        action: "ask",
        id: "0b6f3c0e-1c1a-4a52-9d0e-6a5f0c2b7d11",
        sessionId: "s",
        item: "to be fair",
        lessonId: null,
        questionId: null,
        text: " what? ",
      }),
    ).toEqual({
      action: "ask",
      id: "0b6f3c0e-1c1a-4a52-9d0e-6a5f0c2b7d11",
      sessionId: "s",
      item: "to be fair",
      lessonId: null,
      questionId: null,
      text: "what?",
    })
    expect(
      parsePracticeRequest({ action: "answer", sessionId: "s", lessonId: "l", questionId: "q", answer: { choice: 1 } }),
    ).toEqual({ action: "answer", sessionId: "s", lessonId: "l", questionId: "q", answer: { choice: 1, text: null } })
  })

  it("refuses an answer with neither a choice nor text, and unknown actions", () => {
    expect(
      parsePracticeRequest({ action: "answer", sessionId: "s", lessonId: "l", questionId: "q", answer: {} }),
    ).toBeNull()
    expect(
      parsePracticeRequest({
        action: "answer",
        sessionId: "s",
        lessonId: "l",
        questionId: "q",
        answer: { choice: -1 },
      }),
    ).toBeNull()
    expect(parsePracticeRequest({ action: "grade", sessionId: "s" })).toBeNull()
    const id = "0b2f7c1e-5f0a-4c55-9a38-2f6f0f1f7a11"
    const ask = { action: "ask", sessionId: "s", item: "x", lessonId: null, questionId: null, text: "hi" }
    expect(parsePracticeRequest({ ...ask, id })).not.toBeNull()
    expect(parsePracticeRequest({ ...ask, id, lessonId: 3 })).toBeNull()
    expect(parsePracticeRequest(ask)).toBeNull()
  })
})
