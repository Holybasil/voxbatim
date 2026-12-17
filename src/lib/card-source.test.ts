import { describe, expect, it } from "vitest"

import {
  bareExpression,
  cardState,
  effectiveSource,
  expressionFor,
  placeSources,
  revisionEnrich,
  sourceExpression,
  sourcesOf,
} from "./card-source"
import type { Expression, PlacedExpression } from "./sentence-analysis"
import type { UnitEnrich } from "./units-store"

const sentence = "…and record everything that activates in my brain."

const expression = (patch: Partial<PlacedExpression> = {}): PlacedExpression => ({
  surface: "record everything that activates",
  lemma: "record everything that activates",
  pos: "phrase",
  type: "phrase",
  sense_zh: "记录所有被激活的部分",
  note_zh: "原始解析",
  forms: [],
  example_en: "e",
  example_zh: "例",
  span: "record everything that activates",
  ...patch,
})

const enrich: UnitEnrich = {
  lemmaKey: "record everything that activates",
  lemmaDisplay: "record everything that activates",
  pos: "phrase",
  lexicalType: "phrase",
  senseZh: "记录所有被激活的部分",
  searchPatterns: [],
}

const unit = (contentSource = "", patch: Partial<{ selectedText: string; enrich: UnitEnrich | null }> = {}) => ({
  selectedText: "record everything that activates",
  contentSource,
  enrich,
  ...patch,
})

const reply = (id: string, expressions: PlacedExpression[]) => ({
  id,
  role: "assistant" as const,
  expressions,
})
const question = (id: string) => ({ id, role: "user" as const, expressions: [] })

const SPAN = "record everything that activates"
const original = expression()
const revisedA = expression({ note_zh: "追问 A" })
const revisedB = expression({ note_zh: "追问 B" })
const other = expression({ surface: "in my brain", lemma: "in my brain", span: "in my brain", note_zh: "别的" })

const withReplies = sourcesOf(
  [original],
  [question("q1"), reply("a", [revisedA]), question("q2"), reply("b", [revisedB, other])],
)

describe("effectiveSource", () => {
  it("is the analysis for a card saved from it", () => {
    expect(effectiveSource(unit(""), withReplies)).toBe("")
  })

  it("is the reply the card was updated to", () => {
    expect(effectiveSource(unit("a"), withReplies)).toBe("a")
  })

  it("falls back the way the card was always read when the recorded reply no longer has the expression", () => {
    expect(effectiveSource(unit("gone"), withReplies)).toBe("")
  })

  it("finds the newest reply for an old card saved from a reply, whose source was never recorded", () => {
    const onlyInReplies = sourcesOf([], [reply("a", [revisedA]), reply("b", [revisedB])])
    expect(effectiveSource(unit(""), onlyInReplies)).toBe("b")
  })

  it("is null when no answer has the expression", () => {
    expect(effectiveSource(unit("", { selectedText: "nothing" }), withReplies)).toBeNull()
  })
})

describe("expressionFor", () => {
  it("returns the version the card uses", () => {
    expect(expressionFor(unit(""), withReplies)?.note_zh).toBe("原始解析")
    expect(expressionFor(unit("b"), withReplies)?.note_zh).toBe("追问 B")
  })
})

describe("cardState", () => {
  it("offers update-and-save on a follow-up card revising an analysis card nobody saved", () => {
    expect(cardState(undefined, "a", withReplies, SPAN)).toBe("revision")
    expect(cardState(undefined, "b", withReplies, " record  everything that activates ")).toBe("revision")
  })

  it("is unsaved for an unsaved analysis card, and for a follow-up card the analysis does not have", () => {
    expect(cardState(undefined, null, withReplies, SPAN)).toBe("unsaved")
    expect(cardState(undefined, "b", withReplies, "in my brain")).toBe("unsaved")
  })

  it("never offers an update on an analysis card, before or after the card was updated", () => {
    expect(cardState(unit(""), null, withReplies, SPAN)).toBe("saved")
    expect(cardState(unit("a"), null, withReplies, SPAN)).toBe("saved")
  })

  it("offers an update on a follow-up card whose version the saved card does not use", () => {
    expect(cardState(unit(""), "a", withReplies, SPAN)).toBe("updatable")
    expect(cardState(unit("a"), "b", withReplies, SPAN)).toBe("updatable")
  })

  it("is saved on the follow-up card the saved card already uses", () => {
    expect(cardState(unit("a"), "a", withReplies, SPAN)).toBe("saved")
  })

  it("is saved, not updatable, for an old card saved from a reply when the analysis never had it", () => {
    const onlyInReplies = sourcesOf([], [reply("a", [revisedA]), reply("b", [revisedB])])
    expect(cardState(unit(""), "b", onlyInReplies, SPAN)).toBe("saved")
    expect(cardState(unit(""), "a", onlyInReplies, SPAN)).toBe("saved")
  })

  it("never offers an update on a saved card whose lemma is not known yet", () => {
    expect(cardState(unit("", { enrich: null }), "a", withReplies, SPAN)).toBe("saved")
  })
})

describe("revisionEnrich", () => {
  it("keeps the analysis card's lemma, part of speech and forms, and takes the short sense from the revision", () => {
    const renamed = expression({ lemma: "record everything that is activated", pos: "verb", sense_zh: "  新释义 " })
    const sources = sourcesOf([expression({ forms: ["Record everything that activates"] })], [reply("a", [renamed])])
    expect(revisionEnrich(sources, " record everything  that activates", renamed)).toEqual({
      ...enrich,
      senseZh: "新释义",
      searchPatterns: ["record everything that activates"],
    })
  })

  it("is null when the analysis has no card at that span", () => {
    expect(revisionEnrich(withReplies, "in my brain", other)).toBeNull()
  })
})

describe("sourceExpression", () => {
  it("finds the expression whose span in the caption is the saved text, never one sharing only its lemma", () => {
    const stored = bareExpression(revisedA)
    const sameLemma: Expression = { ...stored, surface: "everything that activates", note_zh: "同原形" }
    expect(sourceExpression("record everything that activates", sentence, [sameLemma, stored])?.note_zh).toBe("追问 A")
    expect(sourceExpression("record everything that activates", sentence, [sameLemma])).toBeNull()
  })
})

describe("placeSources", () => {
  it("drops a follow-up answer's card whose span is not in the caption, as the analysis does", () => {
    const missing = bareExpression(
      expression({ surface: "out of the blue", lemma: "out of the blue", note_zh: "不在句中" }),
    )
    const placed = placeSources(
      [bareExpression(original), missing],
      [{ id: "a", expressions: [missing, bareExpression(revisedA)] }],
      sentence,
    )
    expect(placed.analysis.map(item => item.note_zh)).toEqual(["原始解析"])
    expect(placed.repliesNewestFirst[0].expressions.map(item => item.note_zh)).toEqual(["追问 A"])
  })
})
