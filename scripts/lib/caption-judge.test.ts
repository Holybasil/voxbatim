import assert from "node:assert/strict"
import { describe, it } from "node:test"

import { matchesSchema } from "../../shared/sentence-analysis.ts"
import {
  AGREED_SCHEMA,
  JUDGE_SCHEMA,
  buildAgreedPrompt,
  buildJudgePrompt,
  parseAgreedReply,
  parseJudgeReply,
} from "./caption-judge.ts"

const targets = [
  { en: "And ultimately, we're not just Mabel gazing.", zh: "归根结底，我们不只是在自我陶醉。", heard: [] },
  {
    en: "And it's kind of where I learned to trade.",
    zh: "我也是在那里学会了这一行。",
    heard: [
      { source: "youtube", span: "to", heard: "the" },
      { source: "apple", span: "kind of", heard: "" },
    ],
  },
  { en: "It was, it was, it was the best.", zh: null, heard: [] },
]

const reply = findings => ({ findings })

describe("buildJudgePrompt", () => {
  it("numbers each line and gives its translation and each source's reading", () => {
    const prompt = buildJudgePrompt({ context: [], targets })
    assert.match(prompt, /^<lines>\n1\. EN: And ultimately/)
    assert.match(prompt, /TR: 我也是在那里学会了这一行。/)
    assert.match(prompt, /\n {3}YouTube: heard "the" for "to"\n {3}Apple: nothing here for "kind of"\n/)
    assert.doesNotMatch(prompt, /<context>/)
  })

  it("leaves out a translation that does not exist", () => {
    const prompt = buildJudgePrompt({ context: [], targets })
    assert.match(prompt, /3\. EN: It was, it was, it was the best\.\n<\/lines>$/)
  })

  it("puts preceding lines in a context block that is not numbered", () => {
    const prompt = buildJudgePrompt({ context: [{ en: "Earlier line." }], targets: targets.slice(0, 1) })
    assert.match(prompt, /<context>\n.*\nEarlier line\.\n<\/context>/)
    assert.match(prompt, /<lines>\n1\. EN:/)
  })
})

describe("parseJudgeReply", () => {
  const good = {
    line: 1,
    span: "Mabel gazing",
    replacement: "navel gazing",
    kind: "misheard",
    confidence: "high",
    zhFollows: false,
    reason: "译文是自我陶醉",
  }

  it("locates a valid finding in its line", () => {
    const { findings, rejected } = parseJudgeReply(reply([good]), targets)
    assert.deepEqual(rejected, [])
    assert.equal(findings[0].target, 0)
    assert.equal(targets[0].en.slice(findings[0].start, findings[0].end), "Mabel gazing")
    assert.equal(findings[0].reason, "译文是自我陶醉")
    assert.equal(findings[0].zhFollows, false)
  })

  it("rejects a finding that does not say whether its translation followed the misheard word", () => {
    const unsaid: Partial<typeof good> = { ...good }
    delete unsaid.zhFollows
    const { findings, rejected } = parseJudgeReply(reply([unsaid, { ...good, zhFollows: "yes" }]), targets)
    assert.deepEqual(findings, [])
    assert.deepEqual(
      rejected.map(r => r.problem),
      ["zhFollows must be true or false", "zhFollows must be true or false"],
    )
  })

  it("accepts an empty answer", () => {
    assert.deepEqual(parseJudgeReply({ findings: [] }, targets), { findings: [], rejected: [] })
  })

  it("rejects a span that is not in the line, or is in it twice", () => {
    const { findings, rejected } = parseJudgeReply(
      reply([
        { ...good, span: "Nabel" },
        { ...good, line: 3, span: "it was", replacement: "it is" },
      ]),
      targets,
    )
    assert.deepEqual(findings, [])
    assert.deepEqual(
      rejected.map(r => r.problem),
      ["span is not in the line", "span occurs more than once in the line"],
    )
  })

  it("rejects a line out of range, an unknown kind and a no-op replacement", () => {
    const { rejected } = parseJudgeReply(
      reply([
        { ...good, line: 9 },
        { ...good, kind: "grammar" },
        { ...good, replacement: "Mabel gazing" },
      ]),
      targets,
    )
    assert.deepEqual(
      rejected.map(r => r.problem),
      ["line 9 out of range", "unknown kind grammar", "replacement equals span"],
    )
  })

  it("keeps the valid findings beside the rejected ones", () => {
    const { findings, rejected } = parseJudgeReply(reply([good, { ...good, confidence: "certain" }]), targets)
    assert.equal(findings.length, 1)
    assert.equal(rejected.length, 1)
  })

  it("throws when the reply has no findings list, so the batch is retried", () => {
    assert.throws(() => parseJudgeReply({ result: [] }, targets), /expected/)
    assert.throws(() => parseJudgeReply(null, targets), /expected/)
  })
})

const spotIn = (en, span, youtube, apple) => {
  const start = en.indexOf(span)
  return { start, end: start + span.length, span, youtube, apple }
}

const agreedTargets = [
  {
    en: "They can bring these concepts in.",
    zh: "他们可以把这些概念带进来。",
    prev: "It is delightful.",
    next: null,
    spots: [spotIn("They can bring these concepts in.", "can", "could", "could")],
  },
  {
    en: "So I have a lot of mentioned of things.",
    zh: null,
    prev: null,
    next: "Next line.",
    spots: [spotIn("So I have a lot of mentioned of things.", "of mentioned", "I mentioned", "I mentioned")],
  },
  {
    en: "My impulse is told towards side chat.",
    zh: null,
    prev: null,
    next: null,
    spots: [spotIn("My impulse is told towards side chat.", "told", "", "")],
  },
]

const finding = (line, span, replacement, extra = {}) => ({
  line,
  span,
  replacement,
  kind: "misheard",
  confidence: "high",
  zhFollows: false,
  reason: "两套都听到",
  ...extra,
})

const agreedReply = (findings, kept: { line: number; span?: string; reason?: string }[] = []) => ({ findings, kept })

describe("buildAgreedPrompt", () => {
  it("gives each line its translation, its neighbours and what both recognizers heard there", () => {
    const prompt = buildAgreedPrompt(agreedTargets)
    assert.match(prompt, /^<lines>\n1\. EN: They can bring/)
    assert.match(prompt, /\n {3}TR: 他们可以/)
    assert.match(
      prompt,
      /\n {3}previous: It is delightful\.\n {3}spot: "can": YouTube heard "could", Apple heard "could"/,
    )
    assert.match(prompt, /2\. EN: So I have[^\n]*\n {3}next: Next line\./)
    assert.doesNotMatch(prompt, /previous: null|next: null|TR: null/)
  })

  it("says plainly that a word is absent from both, rather than heard as nothing", () => {
    assert.match(
      buildAgreedPrompt(agreedTargets),
      /3\. EN: My impulse[^\n]*\n {3}spot: "told": neither has it\n<\/lines>$/,
    )
  })
})

describe("parseAgreedReply", () => {
  it("accepts a correction at a listed position", () => {
    const { findings, kept, rejected } = parseAgreedReply(
      agreedReply([finding(1, "can bring", "could bring")]),
      agreedTargets,
    )
    assert.deepEqual([findings.length, kept.length, rejected.length], [1, 0, 0])
    assert.equal(findings[0].target, 0)
    assert.equal(agreedTargets[0].en.slice(findings[0].start, findings[0].end), "can bring")
  })

  it("rejects a correction away from every listed position", () => {
    const { findings, rejected } = parseAgreedReply(agreedReply([finding(1, "concepts", "ideas")]), agreedTargets)
    assert.deepEqual(findings, [])
    assert.deepEqual(
      rejected.map(r => r.problem),
      ["not at a listed position"],
    )
  })

  it("applies a deletion only at high confidence, and keeps the rest with what was wanted", () => {
    const sure = parseAgreedReply(agreedReply([finding(3, "is told towards", "is towards")]), agreedTargets)
    assert.equal(sure.findings.length, 1)

    const unsure = parseAgreedReply(
      agreedReply([finding(3, "is told towards", "is towards", { confidence: "medium", reason: "可能多了" })]),
      agreedTargets,
    )
    assert.deepEqual(unsure.findings, [])
    assert.deepEqual(unsure.kept, [{ target: 2, start: 11, end: 26, reason: "可能多了", proposed: "is towards" }])
  })

  it("holds a medium-confidence substitution to the same bar as the first pass", () => {
    const { findings } = parseAgreedReply(
      agreedReply([finding(1, "can", "could", { confidence: "medium" })]),
      agreedTargets,
    )
    assert.equal(findings.length, 1)
  })

  it("keeps a low-confidence substitution with what was wanted, rather than dropping it from the record", () => {
    const { findings, kept } = parseAgreedReply(
      agreedReply([finding(1, "can", "could", { confidence: "low", reason: "拿不准" })]),
      agreedTargets,
    )
    assert.deepEqual(findings, [])
    assert.deepEqual(kept, [{ target: 0, start: 5, end: 8, reason: "拿不准", proposed: "could" }])
  })

  it("reads the positions kept, choosing the occurrence that is a listed position", () => {
    const { kept } = parseAgreedReply(agreedReply([], [{ line: 2, span: "of", reason: "说得通" }]), agreedTargets)
    assert.deepEqual(kept, [{ target: 1, start: 16, end: 18, reason: "说得通", proposed: null }])
  })

  it("ignores a kept entry it cannot place", () => {
    const { kept } = parseAgreedReply(
      agreedReply([], [{ line: 9, span: "can" }, { line: 1, span: "nowhere" }, { line: 1, span: "They" }, { line: 1 }]),
      agreedTargets,
    )
    assert.deepEqual(kept, [])
  })

  it("throws when the reply has no findings list, so the batch is retried", () => {
    assert.throws(() => parseAgreedReply({ kept: [] }, agreedTargets), /expected/)
    assert.throws(() => parseAgreedReply(null, agreedTargets), /expected/)
  })
})

describe("answer schemas", () => {
  it("accepts the answers the parsers take and rejects a kind outside the list", () => {
    assert.equal(matchesSchema(reply([finding(1, "Mabel", "navel")]), JUDGE_SCHEMA), true)
    assert.equal(matchesSchema(reply([finding(1, "Mabel", "navel", { kind: "slang" })]), JUDGE_SCHEMA), false)
    assert.equal(matchesSchema(reply([finding("1", "Mabel", "navel")]), JUDGE_SCHEMA), false)
    const agreed = agreedReply([finding(1, "concepts", "ideas")], [{ line: 2, span: "of", reason: "说得通" }])
    assert.equal(matchesSchema(agreed, AGREED_SCHEMA), true)
    assert.equal(matchesSchema({ findings: [] }, AGREED_SCHEMA), false)
  })
})
