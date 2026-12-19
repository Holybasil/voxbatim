import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { describe, it } from "node:test"

import { isMature } from "./review-exercise.ts"
import {
  RARE_WORD_MAX,
  buildLibraryIndex,
  chooseSource,
  findLibraryMatches,
  isCommonExpression,
  pickLibraryMatch,
  pickOwnSentence,
} from "./review-library.ts"
import type { SourceChoice } from "./review-library.ts"

const cases = JSON.parse(readFileSync(new URL("../../shared/review-cases.json", import.meta.url), "utf8"))

describe("isMature (shared/review-cases.json)", () => {
  for (const { state, applied, mature } of cases.isMature)
    it(`state ${state} after ${applied} answers`, () => assert.equal(isMature(state, applied), mature))
})

const index = buildLibraryIndex([
  {
    slug: "a",
    name: "Episode A",
    lines: [
      "So we'd already priced in the downturn, honestly.",
      "Markets were pricing in a cut.",
      "The price is right.",
    ],
  },
  { slug: "b", name: "Episode B", lines: ["They priced in everything.", "“Priced in,” he said."] },
])

describe("library matches", () => {
  it("finds a form only as consecutive whole words and returns the line's own text for the span", () => {
    assert.deepEqual(
      findLibraryMatches(index, ["priced in"]).map(match => [match.slug, match.span]),
      [
        ["a", "priced in"],
        ["b", "priced in"],
        ["b", "Priced in"],
      ],
    )
  })

  it("always matches a multi-word expression and calls a single word common past the threshold", () => {
    assert.equal(isCommonExpression(index, ["priced in"]), false)
    const many = buildLibraryIndex([
      { slug: "x", name: "X", lines: Array.from({ length: RARE_WORD_MAX + 1 }, (_, i) => `like ${i}`) },
    ])
    assert.equal(isCommonExpression(many, ["like"]), true)
    assert.equal(isCommonExpression(many, ["unlike"]), false)
  })

  it("skips the saved episode and the lines already used, preferring a new episode, then the shorter line", () => {
    const matches = findLibraryMatches(index, ["priced in", "pricing in"])
    const picked = pickLibraryMatch(matches, {
      slugs: new Set(),
      used: [{ slug: "b", text: "They priced in everything." }],
    })
    assert.deepEqual([picked?.slug, picked?.text], ["a", "Markets were pricing in a cut."])
    assert.equal(pickLibraryMatch(matches, { slugs: new Set(["a", "b"]), used: [] }), null)
  })
})

const own = (unitId, savedAt) => ({
  unitId,
  slug: "mine",
  text: `We priced in the risk (${unitId}).`,
  span: "priced in",
  zh: null,
  savedAt,
})

const attempt = patch => ({
  source: "own",
  slug: "mine",
  sentenceText: "",
  unitId: null,
  kind: "translate",
  appliedAt: "2026-11-10T00:00:00.000Z",
  ...patch,
})

describe("pickOwnSentence", () => {
  it("takes the sentence never tested, then the one tested longest ago, ties to the earliest saved", () => {
    const sentences = [own("u1", "2026-10-01"), own("u2", "2026-10-02"), own("u3", "2026-10-03")]
    assert.equal(pickOwnSentence(sentences, [attempt({ unitId: "u1" })])?.unitId, "u2")
    const tested = [
      attempt({ unitId: "u1", appliedAt: "2026-11-03" }),
      attempt({ unitId: "u2", appliedAt: "2026-11-01" }),
      attempt({ unitId: "u3", appliedAt: "2026-11-02" }),
    ]
    assert.equal(pickOwnSentence(sentences, tested)?.unitId, "u2")
  })
})

describe("chooseSource", () => {
  const library = {
    index: buildLibraryIndex([
      { slug: "mine", name: "Mine", lines: ["Already priced in, sure."] },
      { slug: "other", name: "Other", lines: ["The market priced in a cut.", "Rates were priced in early."] },
    ]),
    translationOf: (slug, text) => (text.startsWith("The market") ? "市场已经消化了降息" : null),
  }
  const choose = patch =>
    chooseSource({
      mature: true,
      own: [own("u1", "2026-10-01T00:00:00.000Z")],
      attempts: [],
      forms: ["price in", "priced in"],
      episodeName: () => "Mine",
      library,
      ...patch,
    })

  it("uses a saved sentence until the card is mature", () => {
    const choice = choose({ mature: false }) as Extract<SourceChoice, { sentence: unknown }>
    assert.deepEqual([choice.source, choice.sentence.unitId, choice.sentence.episodeName], ["own", "u1", "Mine"])
  })

  it("finds the expression in another episode once mature, with that episode's translation", () => {
    const { sentence } = choose({}) as Extract<SourceChoice, { sentence: unknown }>
    assert.deepEqual(
      [sentence.slug, sentence.text, sentence.span, sentence.zh],
      ["other", "The market priced in a cut.", "priced in", "市场已经消化了降息"],
    )
  })

  it("asks the mentor for a sentence once three library lines are used or none is left", () => {
    const lines = ["a", "b", "c"].map(text => attempt({ source: "library", slug: "x", sentenceText: text }))
    assert.deepEqual(choose({ attempts: lines }), { source: "generated" })
    assert.deepEqual(choose({ forms: ["price out"] }), { source: "generated" })
  })

  it("has nothing to offer for a card with no saved sentence left", () => {
    assert.equal(choose({ own: [] }), null)
  })
})
