import assert from "node:assert/strict"
import { describe, it } from "node:test"

import { matchesSchema } from "../../shared/sentence-analysis.ts"
import {
  GLOSSARY_SCHEMA,
  buildBatches,
  buildGlossaryPrompt,
  buildUserPrompt,
  extractJson,
  parseGlossary,
  parseTranslations,
  translationSchema,
} from "./translate-prompt.mjs"

const seq = n => Array.from({ length: n }, (_, i) => `s${i + 1}`)

describe("buildBatches", () => {
  it("covers every sentence exactly once, in order", () => {
    const sentences = seq(45)
    const batches = buildBatches(sentences, { chunk: 20, overlap: 10 })
    assert.deepEqual(
      batches.flatMap(b => b.targets),
      sentences,
    )
  })

  it("gives the first batch no context", () => {
    const [first] = buildBatches(seq(45), { chunk: 20, overlap: 10 })
    assert.deepEqual(first.context, [])
  })

  it("hands each later batch the preceding sentences as context", () => {
    const [, second] = buildBatches(seq(45), { chunk: 20, overlap: 10 })
    assert.deepEqual(second.context, seq(15).slice(5))
    assert.equal(second.targets[0], "s16")
  })

  const sizes = (n, chunk = 300) => buildBatches(seq(n), { chunk }).map(b => b.targets.length)

  it("folds a tail under a quarter batch into the batches before it", () => {
    assert.deepEqual(sizes(924), [308, 308, 308])
  })

  it("keeps the batch count when the tail is a quarter batch or more, and evens the sizes", () => {
    assert.deepEqual(sizes(1071), [268, 268, 268, 267])
    assert.deepEqual(sizes(445), [223, 222])
    assert.deepEqual(sizes(375), [188, 187])
  })

  it("keeps a single batch at or under the chunk", () => {
    assert.deepEqual(sizes(300), [300])
    assert.deepEqual(sizes(1), [1])
  })

  it("never makes a batch larger than a chunk and a quarter, and covers every sentence once", () => {
    for (const chunk of [1, 3, 7, 20, 300])
      for (let n = 1; n <= 1500; n++) {
        const batches = buildBatches(seq(n), { chunk, overlap: 10 })
        const lengths = batches.map(b => b.targets.length)
        assert.ok(Math.max(...lengths) <= chunk * 1.25, `n=${n} chunk=${chunk}: ${lengths}`)
        assert.ok(Math.max(...lengths) - Math.min(...lengths) <= 1, `n=${n} chunk=${chunk}: ${lengths}`)
        assert.deepEqual(
          batches.flatMap(b => b.targets),
          seq(n),
        )
      }
  })

  it("never puts a context sentence in its own batch's targets", () => {
    for (const b of buildBatches(seq(100), { chunk: 7, overlap: 30 }))
      for (const c of b.context) assert.ok(!b.targets.includes(c), `${c} is both context and target`)
  })

  it("clamps context at the start instead of wrapping", () => {
    const [, second] = buildBatches(seq(10), { chunk: 3, overlap: 10 })
    assert.deepEqual(second.context, ["s1", "s2", "s3"])
  })

  it("handles an empty transcript", () => {
    assert.deepEqual(buildBatches([]), [])
  })

  it("rejects a nonsense chunk size", () => {
    assert.throws(() => buildBatches(seq(3), { chunk: 0 }), /positive integer/)
    assert.throws(() => buildBatches(seq(3), { overlap: -1 }), /non-negative integer/)
  })
})

describe("buildUserPrompt", () => {
  it("numbers targets from 1", () => {
    const prompt = buildUserPrompt({ context: [], targets: ["alpha", "beta"] })
    assert.match(prompt, /^<translate>\n1\. alpha\n2\. beta\n<\/translate>$/)
  })

  it("marks context as not-to-be-translated and leaves it unnumbered", () => {
    const prompt = buildUserPrompt({ context: ["earlier"], targets: ["now"] })
    assert.match(prompt, /<context>[\s\S]*不要翻译[\s\S]*earlier[\s\S]*<\/context>/)
    // Numbering is what the reply keys off — a numbered context line would collide with a target.
    assert.doesNotMatch(prompt, /1\. earlier/)
    assert.match(prompt, /1\. now/)
  })

  it("opens with the episode's show, title and description, for reading only", () => {
    const prompt = buildUserPrompt(
      { context: [], targets: ["We use Claude Code."] },
      { show: "Syntax", title: "Mourning the Death of Code", description: "Wes and Scott talk agents." },
    )
    assert.match(
      prompt,
      /^<episode>[\s\S]*不要翻译[\s\S]*Syntax[\s\S]*Mourning the Death of Code[\s\S]*Wes and Scott talk agents\.[\s\S]*<\/episode>\n/,
    )
    assert.doesNotMatch(prompt, /1\. Syntax/)
    assert.match(prompt, /<translate>\n1\. We use Claude Code\.\n<\/translate>$/)
  })

  it("hands the glossary over for reading only, between the episode and the context", () => {
    const prompt = buildUserPrompt(
      { context: ["earlier"], targets: ["The Frontier team ships."] },
      { show: "Every" },
      { "Frontier team": "Frontier 团队" },
    )
    assert.match(
      prompt,
      /<\/episode>\n\n<glossary>[\s\S]*不要翻译[\s\S]*Frontier team → Frontier 团队\n<\/glossary>\n\n<context>/,
    )
    assert.doesNotMatch(prompt, /1\. Frontier team →/)
    assert.match(prompt, /<translate>\n1\. The Frontier team ships\.\n<\/translate>$/)
  })

  it("leaves the glossary block out when there is none or it is empty", () => {
    for (const glossary of [undefined, null, {}])
      assert.doesNotMatch(buildUserPrompt({ context: [], targets: ["x"] }, {}, glossary), /glossary/)
  })

  it("leaves out fields the episode does not have", () => {
    const prompt = buildUserPrompt({ context: [], targets: ["x"] }, { show: "Syntax", title: null, description: "" })
    assert.match(prompt, /Syntax/)
    assert.doesNotMatch(prompt, /标题|简介/)
  })
})

describe("translationSchema", () => {
  it("accepts exactly the batch's line numbers, each a string", () => {
    const schema = translationSchema(3)
    assert.equal(matchesSchema({ 1: "一", 2: "二", 3: "三" }, schema), true)
    assert.equal(matchesSchema({ 1: "一", 3: "三" }, schema), false)
    assert.equal(matchesSchema({ 1: "一", 2: "二", 3: "三", 4: "四" }, schema), false)
    assert.equal(matchesSchema({ 1: "一", 2: ["二"], 3: "三" }, schema), false)
  })
})

describe("parseTranslations", () => {
  it("returns translations in target order", () => {
    assert.deepEqual(parseTranslations({ 1: "一", 2: "二" }, 2), ["一", "二"])
  })

  it("does not trust key order in the reply", () => {
    assert.deepEqual(parseTranslations({ 2: "二", 1: "一" }, 2), ["一", "二"])
  })

  it("trims surrounding whitespace in a value", () => {
    assert.deepEqual(parseTranslations({ 1: "  一  " }, 1), ["一"])
  })

  it("names the missing line rather than silently shifting the rest", () => {
    assert.throws(() => parseTranslations({ 1: "一", 3: "三" }, 3), /missing or empty at line\(s\) 2 of 3/)
  })

  it("rejects an empty translation", () => {
    assert.throws(() => parseTranslations({ 1: "一", 2: "   " }, 2), /line\(s\) 2/)
  })

  it("rejects a positional array", () => {
    assert.throws(() => parseTranslations(["一", "二"], 2), /expected a JSON object, got an array/)
  })

  it("rejects keys outside the batch", () => {
    assert.throws(() => parseTranslations({ 1: "一", 2: "二", 3: "三" }, 2), /unexpected key\(s\): 3/)
    assert.throws(() => parseTranslations({ 1: "一", note: "x" }, 1), /unexpected key\(s\): note/)
  })

  it("rejects a missing structured answer", () => {
    assert.throws(() => parseTranslations(null, 1), /expected a JSON object, got null/)
  })
})

describe("extractJson", () => {
  it("strips a markdown fence", () => {
    assert.deepEqual(extractJson('```json\n{"1":"一"}\n```'), { 1: "一" })
  })

  it("survives prose around the object", () => {
    assert.deepEqual(extractJson('好的，这是译文：\n{"1":"一"}\n希望有帮助'), { 1: "一" })
  })

  it("reports a reply with no JSON at all", () => {
    assert.throws(() => extractJson("抱歉，我无法翻译这段内容。"), /no JSON object found/)
  })
})

describe("buildGlossaryPrompt", () => {
  it("hands over the whole transcript after the episode block", () => {
    const prompt = buildGlossaryPrompt(["one", "two"], { title: "T" })
    assert.match(prompt, /^<episode>[\s\S]*标题：T[\s\S]*<\/episode>\n\n<transcript>\none\ntwo\n<\/transcript>$/)
  })
})

describe("parseGlossary", () => {
  it("returns the terms with whitespace trimmed", () => {
    assert.deepEqual(
      parseGlossary({
        terms: [
          { term: " Frontier team ", rendering: " Frontier 团队 " },
          { term: "token", rendering: "token" },
        ],
      }),
      { "Frontier team": "Frontier 团队", token: "token" },
    )
  })

  it("accepts an empty glossary", () => {
    assert.deepEqual(parseGlossary({ terms: [] }), {})
  })

  it("rejects a term or rendering that is not a non-empty string", () => {
    assert.throws(() => parseGlossary({ terms: [{ term: "Frontier team", rendering: "  " }] }), /Frontier team/)
    assert.throws(() => parseGlossary({ terms: [{ term: " ", rendering: "团队" }] }), /no usable/)
  })

  it("rejects a reply without a terms list", () => {
    assert.throws(() => parseGlossary({ "Frontier team": "Frontier 团队" }), /expected \{"terms": \[\.\.\.\]\}/)
    assert.throws(() => parseGlossary(null), /expected \{"terms"/)
  })
})

describe("GLOSSARY_SCHEMA", () => {
  it("accepts the list parseGlossary takes and rejects the old term-to-rendering map", () => {
    assert.equal(matchesSchema({ terms: [{ term: "token", rendering: "token" }] }, GLOSSARY_SCHEMA), true)
    assert.equal(matchesSchema({ terms: [] }, GLOSSARY_SCHEMA), true)
    assert.equal(matchesSchema({ token: "token" }, GLOSSARY_SCHEMA), false)
  })
})
