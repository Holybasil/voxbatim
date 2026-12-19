import assert from "node:assert/strict"
import { describe, it } from "node:test"

import type { PracticeSentence, Sense } from "./practice-items.ts"
import { assembleQuestions, checkQuestion, fitsWeakness } from "./practice-items.ts"

const senses: Sense[] = [
  { id: "S1", senseNo: 1, zh: "开车去接（人）" },
  { id: "S2", senseNo: 2, zh: "（不刻意地）学会" },
]
const sentences = new Map<string, PracticeSentence>([
  ["Q1", { slug: "a", text: "I'll pick you up at six.", span: "pick you up", senses, savedSense: null }],
  ["Q2", { slug: "b", text: "She picked up French in a year.", span: "picked up", senses, savedSense: senses[1] }],
])
const meaning = (over = {}) => ({
  sentence: "Q1",
  type: "meaning",
  sense: "S1",
  distractors: [
    { source: "sense", sense: "S2", text_zh: "", why_wrong_zh: "这里是去接人，不是学会。" },
    { source: "misread", sense: "", text_zh: "捡起来", why_wrong_zh: "你上次把它读成了字面的捡起。" },
  ],
  why_wrong_zh: "",
  ...over,
})

describe("assembleQuestions — meaning", () => {
  const { questions, problems } = assembleQuestions([meaning()], { sentences, needsMisread: true })
  const [question] = questions

  it("takes the right option from the data and keeps every option distinct", () => {
    assert.deepEqual(problems, [])
    assert.equal(question.options[question.answer], "开车去接（人）")
    assert.equal(new Set(question.options).size, question.options.length)
    assert.ok(question.options.includes("（不刻意地）学会"))
  })

  it("has exactly one right answer and an explanation for each wrong option", () => {
    assert.equal(checkQuestion(question), null)
    assert.equal(question.whyWrong.filter(note => note === null).length, 1)
  })

  it("includes the learner's own misreading when there is one", () => {
    assert.ok(question.options.includes("捡起来"))
    const without = assembleQuestions(
      [meaning({ distractors: [meaning().distractors[0], { ...meaning().distractors[1], source: "literal" }] })],
      { sentences, needsMisread: true },
    )
    assert.equal(without.questions.length, 0)
    assert.match(without.problems[0], /misreading/)
  })

  it("uses the saved sense for the learner's own line, whatever the model said", () => {
    const own = assembleQuestions(
      [
        meaning({
          sentence: "Q2",
          sense: "S1",
          distractors: [
            { source: "sense", sense: "S1", text_zh: "", why_wrong_zh: "接人要有人。" },
            { source: "literal", sense: "", text_zh: "拿起", why_wrong_zh: "字面意思。" },
          ],
        }),
      ],
      { sentences, needsMisread: false },
    )
    assert.equal(own.questions[0].options[own.questions[0].answer], "（不刻意地）学会")
  })

  it("refuses repeated options, a wrong option naming the right sense, and unknown senses", () => {
    const repeated = meaning({
      distractors: [
        { source: "misread", text_zh: "开车去接（人）", why_wrong_zh: "x" },
        { source: "literal", text_zh: "拿", why_wrong_zh: "y" },
      ],
    })
    const sameSense = meaning({
      distractors: [
        { source: "sense", sense: "S1", why_wrong_zh: "x" },
        { source: "literal", text_zh: "拿", why_wrong_zh: "y" },
      ],
    })
    const unknown = meaning({ sense: "S9" })
    const result = assembleQuestions([repeated, sameSense, unknown], { sentences, needsMisread: false })
    assert.equal(result.questions.length, 0)
    assert.equal(result.problems.length, 3)
  })

  it("refuses a wrong option with no explanation", () => {
    const result = assembleQuestions(
      [
        meaning({
          distractors: [
            { source: "literal", text_zh: "拿", why_wrong_zh: "" },
            { source: "misread", text_zh: "捡", why_wrong_zh: "y" },
          ],
        }),
      ],
      { sentences, needsMisread: false },
    )
    assert.equal(result.questions.length, 0)
  })
})

const fill = (sentence, over = {}) => ({
  sentence,
  type: "fill",
  sense: "S2",
  distractors: [
    { source: "near", sense: "", text_zh: "", text_en: "pick sth out", why_wrong_zh: "挑出来，不是学会。" },
    { source: "near", sense: "", text_zh: "", text_en: "take up", why_wrong_zh: "开始做，不是学会。" },
    { source: "near", sense: "", text_zh: "", text_en: "make up", why_wrong_zh: "编造，不是学会。" },
  ],
  why_wrong_zh: "",
  ...over,
})

describe("assembleQuestions — fill", () => {
  const options = { sentences, needsMisread: false, display: "pick sth up", pick: () => 2 }

  it("blanks the expression and offers it among four bare expressions, each wrong one explained", () => {
    const { questions, problems } = assembleQuestions([fill("Q2")], options)
    assert.deepEqual(problems, [])
    assert.deepEqual(questions[0], {
      id: "q1",
      type: "fill",
      sentence: "She picked up French in a year.",
      slug: "b",
      span: "picked up",
      options: ["pick out", "take up", "pick up", "make up"],
      answer: 2,
      whyWrong: ["挑出来，不是学会。", "开始做，不是学会。", null, "编造，不是学会。"],
    })
    assert.equal(checkQuestion(questions[0]), null)
  })

  it("refuses fewer than three wrong expressions, an unexplained one, or one that reads like the answer", () => {
    const short = fill("Q2", { distractors: fill("Q2").distractors.slice(0, 2) })
    const unexplained = fill("Q2", {
      distractors: [...fill("Q2").distractors.slice(0, 2), { source: "near", text_en: "set up", why_wrong_zh: "" }],
    })
    const same = fill("Q2", {
      distractors: [
        ...fill("Q2").distractors.slice(0, 2),
        { source: "near", text_en: "pick up sth", why_wrong_zh: "x" },
      ],
    })
    for (const raw of [short, unexplained, same]) assert.equal(assembleQuestions([raw], options).questions.length, 0)
  })

  it("refuses a sentence where the expression carries none of the known senses", () => {
    const { questions, problems } = assembleQuestions([fill("Q1", { sense: "" })], options)
    assert.equal(questions.length, 0)
    assert.match(problems[0], /no known sense/)
  })

  it("stops at four questions and never asks one sentence the same way twice", () => {
    const { questions, problems } = assembleQuestions(
      [
        fill("Q1", { sense: "S1" }),
        fill("Q1", { sense: "S1" }),
        fill("Q2"),
        meaning(),
        meaning({
          sentence: "Q2",
          distractors: [
            { source: "sense", sense: "S1", why_wrong_zh: "x" },
            { source: "literal", text_zh: "拿", why_wrong_zh: "y" },
          ],
        }),
        fill("Q2"),
      ],
      options,
    )
    assert.equal(questions.length, 4)
    assert.equal(problems.length, 1)
  })
})

describe("answer position", () => {
  it("puts the right option where the picker says, so it is not tied to the question number", () => {
    const at = count =>
      assembleQuestions([meaning()], { sentences, needsMisread: true, pick: () => count }).questions[0]
    assert.equal(at(0).answer, 0)
    assert.equal(at(2).answer, 2)
    assert.equal(at(2).options[2], "开车去接（人）")
  })

  it("spreads across positions by default", () => {
    const positions = new Set(
      Array.from(
        { length: 40 },
        () => assembleQuestions([meaning()], { sentences, needsMisread: true }).questions[0].answer,
      ),
    )
    assert.ok(positions.size > 1)
  })
})

describe("assembleQuestions — contrast", () => {
  const withContrast = new Map<string, PracticeSentence>([
    ...sentences,
    [
      "Q3",
      {
        slug: "c",
        text: "Can you pick out the red one?",
        span: "pick out",
        senses: [],
        savedSense: null,
        contrast: true,
      },
    ],
  ])
  const contrast = {
    sentence: "Q3",
    type: "contrast",
    sense: "",
    distractors: [],
    why_wrong_zh: "pick up 是拿起，这里是挑出来。",
  }
  const options = {
    sentences: withContrast,
    needsMisread: false,
    display: "pick up",
    confusedWith: "pick out",
    pick: () => 1,
  }

  it("blanks the confused expression and offers it beside the practised one, the confused one right", () => {
    const { questions } = assembleQuestions([contrast], options)
    assert.deepEqual(questions[0], {
      id: "q1",
      type: "contrast",
      sentence: "Can you pick out the red one?",
      slug: "c",
      span: "pick out",
      options: ["pick up", "pick out"],
      answer: 1,
      whyWrong: ["pick up 是拿起，这里是挑出来。", null],
    })
    assert.equal(checkQuestion(questions[0]), null)
  })

  it("drops the sth and sb placeholders from both choices", () => {
    const { questions } = assembleQuestions([contrast], {
      ...options,
      display: "pick sth up",
      confusedWith: "pick sb out",
    })
    assert.deepEqual(questions[0].options, ["pick up", "pick out"])
  })

  it("asks a contrast only on a line holding the confused expression, and every other question on the practised one", () => {
    const { questions, problems } = assembleQuestions([{ ...contrast, sentence: "Q1" }, fill("Q3")], options)
    assert.equal(questions.length, 0)
    assert.equal(problems.length, 2)
  })
})

describe("fitsWeakness", () => {
  const question = (type, sources: string[] = [], slug = "a") => ({ type, sources, slug })

  it("wants a literal option for a literal reading and a near one for a missed nuance", () => {
    assert.equal(fitsWeakness([question("meaning", ["literal"]), question("fill")], { weakness: "literal" }), null)
    assert.match(fitsWeakness([question("meaning", ["sense"])], { weakness: "literal" })!, /literal/)
    assert.equal(fitsWeakness([question("meaning", ["near"])], { weakness: "nuance" }), null)
    assert.match(fitsWeakness([question("fill")], { weakness: "nuance" })!, /near/)
  })

  it("wants a contrast for a confusion when the library had a line, else an option with the confused meaning", () => {
    assert.equal(fitsWeakness([question("contrast")], { weakness: "confusion", contrastLines: 1 }), null)
    assert.match(
      fitsWeakness([question("meaning", ["confused"])], { weakness: "confusion", contrastLines: 1 })!,
      /contrast/,
    )
    assert.equal(fitsWeakness([question("meaning", ["confused"])], { weakness: "confusion", contrastLines: 0 }), null)
  })

  it("wants only fill-ins for usage, and both kinds for not remembered", () => {
    assert.equal(fitsWeakness([question("fill"), question("fill")], { weakness: "usage" }), null)
    assert.match(fitsWeakness([question("fill"), question("meaning")], { weakness: "usage" })!, /fill/)
    assert.equal(fitsWeakness([question("fill"), question("meaning")], { weakness: "not_remembered" }), null)
    assert.match(fitsWeakness([question("fill")], { weakness: "not_remembered" })!, /both/)
  })

  it("wants lines from three episodes for a context, or as many as the library had", () => {
    const spread = ["a", "b", "c"].map(slug => question("meaning", [], slug))
    assert.equal(fitsWeakness(spread, { weakness: "context", episodes: 5 }), null)
    assert.match(fitsWeakness(spread.slice(0, 2), { weakness: "context", episodes: 5 })!, /3 episodes/)
    assert.equal(fitsWeakness(spread.slice(0, 2), { weakness: "context", episodes: 2 }), null)
  })
})
