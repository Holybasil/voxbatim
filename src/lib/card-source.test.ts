import { describe, expect, it } from "vitest"

import {
  bareExpression,
  cardState,
  diffBase,
  effectiveSource,
  expressionFor,
  jumpSource,
  newestWith,
  placeSources,
  revisionEnrich,
  revisionLemma,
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
const onlyInReplies = sourcesOf([], [reply("a", [revisedA]), reply("b", [revisedB])])
const revisedC = expression({ note_zh: "追问 C" })
const threeReplies = sourcesOf([], [reply("a", [revisedA]), reply("b", [revisedB]), reply("c", [revisedC])])

describe("newestWith", () => {
  it("is the last reply with the expression, however many came before", () => {
    expect(newestWith(threeReplies, SPAN)).toBe("c")
    expect(newestWith(withReplies, "in my brain")).toBe("b")
    expect(newestWith(withReplies, "nothing")).toBeNull()
  })
})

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
  it("offers update-and-save only on the newest follow-up card revising an analysis card nobody saved", () => {
    expect(cardState(undefined, "b", withReplies, " record  everything that activates ")).toBe("revision")
    expect(cardState(undefined, "a", withReplies, SPAN)).toBe("unsaved")
  })

  it("offers update-and-save on the newest follow-up card revising an earlier answer's card when the analysis has none", () => {
    expect(cardState(undefined, "b", onlyInReplies, SPAN)).toBe("revision")
    expect(cardState(undefined, "a", onlyInReplies, SPAN)).toBe("unsaved")
  })

  it("is unsaved for an unsaved analysis card, and for a follow-up card the analysis does not have", () => {
    expect(cardState(undefined, null, withReplies, SPAN)).toBe("unsaved")
    expect(cardState(undefined, "b", withReplies, "in my brain")).toBe("unsaved")
  })

  it("never offers an update on an analysis card, before or after the card was updated", () => {
    expect(cardState(unit(""), null, withReplies, SPAN)).toBe("saved")
    expect(cardState(unit("a"), null, withReplies, SPAN)).toBe("saved")
  })

  it("offers an update on the newest follow-up card newer than the version the saved card uses", () => {
    expect(cardState(unit(""), "b", withReplies, SPAN)).toBe("updatable")
    expect(cardState(unit("a"), "b", withReplies, SPAN)).toBe("updatable")
  })

  it("folds a follow-up card between the saved version and the newest one", () => {
    expect(cardState(unit(""), "a", withReplies, SPAN)).toBe("superseded")
  })

  it("offers an update on a newer follow-up card when the analysis never had it", () => {
    expect(cardState(unit("a"), "b", onlyInReplies, SPAN)).toBe("updatable")
  })

  it("folds a follow-up card older than the version the saved card uses, with or without the analysis", () => {
    expect(cardState(unit("b"), "a", withReplies, SPAN)).toBe("superseded")
    expect(cardState(unit("b"), "a", onlyInReplies, SPAN)).toBe("superseded")
    expect(cardState(unit("b"), null, withReplies, SPAN)).toBe("saved")
  })

  it("is synced on the newest follow-up card once the saved card uses it and the analysis shows the expression", () => {
    expect(cardState(unit("b"), "b", withReplies, SPAN)).toBe("synced")
  })

  it("folds the follow-up card in use as an older one once a newer answer revises it", () => {
    expect(cardState(unit("a"), "a", withReplies, SPAN)).toBe("superseded")
  })

  it("keeps the follow-up card in use open when the analysis never had the expression, newest or not", () => {
    expect(cardState(unit("b"), "b", onlyInReplies, SPAN)).toBe("saved")
    expect(cardState(unit("a"), "a", onlyInReplies, SPAN)).toBe("saved")
  })

  it("reads an old card saved from a reply, whose source was never recorded, as the newest reply's version", () => {
    expect(cardState(unit(""), "b", onlyInReplies, SPAN)).toBe("saved")
    expect(cardState(unit(""), "a", onlyInReplies, SPAN)).toBe("superseded")
  })

  it("never offers an update on a saved card whose lemma is not known yet", () => {
    expect(cardState(unit("", { enrich: null }), "a", withReplies, SPAN)).toBe("saved")
  })

  it("offers an update again on the follow-up card the saved card uses when its lemma is not the saved one", () => {
    const renamed = sourcesOf([original], [reply("a", [expression({ lemma: "keep sb/sth recording everything" })])])
    expect(cardState(unit("a"), "a", renamed, SPAN)).toBe("updatable")
  })

  it("is synced when the follow-up card's lemma differs from the saved one only in case or placeholders", () => {
    const same = sourcesOf([original], [reply("a", [expression({ lemma: "Record sth everything that activates" })])])
    expect(cardState(unit("a"), "a", same, SPAN)).toBe("synced")
  })
})

describe("jumpSource", () => {
  it("is the analysis card once the newest follow-up card is synced, from that card and from older ones", () => {
    expect(jumpSource(unit("b"), withReplies, SPAN)).toBe("")
  })

  it("is the newest follow-up card while the saved card still uses an earlier version", () => {
    expect(jumpSource(unit(""), withReplies, SPAN)).toBe("b")
    expect(jumpSource(unit("a"), withReplies, SPAN)).toBe("b")
  })

  it("is the newest follow-up card, updated to or not, when the analysis never had the expression", () => {
    expect(jumpSource(unit("b"), onlyInReplies, SPAN)).toBe("b")
    expect(jumpSource(unit("a"), onlyInReplies, SPAN)).toBe("b")
  })
})

describe("diffBase", () => {
  it("is the analysis card whenever the analysis has the span", () => {
    expect(diffBase(undefined, "b", withReplies, SPAN)).toBe("")
    expect(diffBase(unit("a"), "b", withReplies, SPAN)).toBe("")
  })

  it("is the reply the saved card uses when the analysis has no card", () => {
    expect(diffBase(unit("a"), "c", threeReplies, SPAN)).toBe("a")
  })

  it("is the nearest earlier reply with the span for an unsaved card the analysis does not have", () => {
    expect(diffBase(undefined, "c", threeReplies, SPAN)).toBe("b")
  })

  it("is null when nothing earlier has the span", () => {
    expect(diffBase(undefined, "a", threeReplies, SPAN)).toBeNull()
  })
})

describe("revisionEnrich", () => {
  it("keeps the analysis card's part of speech and forms, and takes the lemma and short sense from the revision", () => {
    const renamed = expression({ lemma: " keep sb/sth recorded ", pos: "verb", sense_zh: "  新释义 " })
    const sources = sourcesOf([expression({ forms: ["Record everything that activates"] })], [reply("a", [renamed])])
    expect(revisionEnrich(sources, " record everything  that activates", renamed, "a")).toEqual({
      ...enrich,
      lemmaKey: "keep recorded",
      lemmaDisplay: "keep sb/sth recorded",
      senseZh: "新释义",
      searchPatterns: ["record everything that activates"],
    })
  })

  it("keeps an earlier answer's forms and takes the revision's lemma when the analysis has no card at that span", () => {
    const earlier = expression({ lemma: "record everything", forms: ["records everything"] })
    const later = expression({ lemma: "record all", sense_zh: "新释义" })
    const sources = sourcesOf([], [reply("a", [earlier]), reply("b", [later])])
    expect(revisionEnrich(sources, SPAN, later, "b")).toMatchObject({
      lemmaKey: "record all",
      senseZh: "新释义",
      searchPatterns: ["records everything"],
    })
  })

  it("falls back to the revision's own lemma when nothing earlier has the span", () => {
    expect(revisionEnrich(withReplies, "in my brain", other, "b")).toMatchObject({ lemmaKey: "in my brain" })
  })
})

describe("revisionLemma", () => {
  it("takes the revision's lemma when its key differs from the saved one", () => {
    expect(revisionLemma(enrich, { lemma: " keep sb/sth recorded " })).toEqual({
      lemmaKey: "keep recorded",
      lemmaDisplay: "keep sb/sth recorded",
    })
  })

  it("keeps the saved lemma when the revision's differs only in case, or has no key", () => {
    const saved = { lemmaKey: enrich.lemmaKey, lemmaDisplay: enrich.lemmaDisplay }
    expect(revisionLemma(enrich, { lemma: "Record everything that activates" })).toEqual(saved)
    expect(revisionLemma(enrich, { lemma: "sth" })).toEqual(saved)
  })

  it("takes the revision's wording when only placeholders tell the two apart", () => {
    expect(revisionLemma({ lemmaKey: "said", lemmaDisplay: "said" }, { lemma: "said sth" })).toEqual({
      lemmaKey: "said",
      lemmaDisplay: "said sth",
    })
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
