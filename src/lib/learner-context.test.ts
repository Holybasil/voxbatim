import { describe, expect, it } from "vitest"

import {
  type ContextUnit,
  basedOnLabels,
  buildLearnerContext,
  consultedFrom,
  learnerDayKey,
  parseConsulted,
  passedOverFrom,
  relatedRecords,
  resolveSavedBefore,
} from "./learner-context"
import type { Tier } from "./review-history"
import { cardKey } from "./review-plan"

const unit = (over: Partial<ContextUnit> & Pick<ContextUnit, "id" | "lemmaKey">): ContextUnit => ({
  slug: "other",
  sentenceText: `Saved line for ${over.id}.`,
  selectedText: null,
  lemmaDisplay: over.lemmaKey,
  senseNo: 0,
  senseZh: null,
  searchPatterns: [],
  createdAt: "2026-11-12T02:00:00.000Z",
  ...over,
})

const pickUpFetch = unit({ id: "u1", lemmaKey: "pick up", senseNo: 1, senseZh: "接人", searchPatterns: ["picked up"] })
const pickUpLearn = unit({ id: "u2", lemmaKey: "pick up", senseNo: 2, senseZh: "学会" })
const toBeFair = unit({ id: "u3", lemmaKey: "to be fair", searchPatterns: ["to be fair"] })
const honestly = unit({ id: "u4", lemmaKey: "honestly" })
const here = unit({
  id: "u5",
  lemmaKey: "pick up",
  senseNo: 1,
  slug: "ep",
  sentenceText: "She picked up French fast.",
  searchPatterns: ["picked up"],
})

const base = {
  slug: "ep",
  sentence: "She picked up French fast.",
  units: [pickUpFetch, pickUpLearn, toBeFair, honestly, here],
  tiers: new Map<string, Tier>([
    [cardKey("pick up", 1), "learned"],
    [cardKey("pick up", 2), "shaky"],
  ]),
  profile: [],
  links: [{ lemmaA: "honestly", lemmaB: "pick up", relation: "confusable" as const }],
}

describe("buildLearnerContext", () => {
  it("lists the saved senses whose forms appear in the sentence, with tier and whether every sense is learned", () => {
    const context = buildLearnerContext(base)
    expect(context.block).toContain("<saved_here>")
    expect(context.block).toContain("saved sense: 接人 — tier: learned — not every saved sense learned")
    expect(context.block).not.toContain("to be fair")
  })

  it("offers other senses of the same word and linked expressions, never the line's own save", () => {
    const context = buildLearnerContext(base)
    expect(context.candidates).toEqual([
      { id: "unit:u1", unitId: "u1", relation: "same_word" },
      { id: "unit:u2", unitId: "u2", relation: "same_word" },
      { id: "unit:u4", unitId: "u4", relation: "confusable" },
    ])
  })

  it("lists every expression passed over, whether or not it appears in the sentence", () => {
    const context = buildLearnerContext({
      ...base,
      sentence: "Nothing saved here.",
      links: [],
      passedOver: [
        { lemmaKey: "be like", times: 8 },
        { lemmaKey: "prep for", times: 3 },
      ],
    })
    expect(context.block).toBe(
      "<passed_over>\n“be like” — given on 8 sentences, not saved\n“prep for” — given on 3 sentences, not saved\n</passed_over>",
    )
    expect(context.candidates).toEqual([])
  })

  it("puts the passed-over list after what was saved", () => {
    const block = buildLearnerContext({ ...base, passedOver: [{ lemmaKey: "be like", times: 3 }] }).block!
    expect(block.indexOf("</saved_before_candidates>")).toBeLessThan(block.indexOf("<passed_over>"))
  })

  it("returns no block when there is nothing to say", () => {
    expect(buildLearnerContext({ ...base, sentence: "Nothing saved here.", links: [] }).block).toBeNull()
  })

  it("names the trouble recorded for a sense in the profile", () => {
    const context = buildLearnerContext({
      ...base,
      profile: [
        {
          id: "p2",
          kind: "expression",
          lemmaKey: "pick up",
          senseNo: 1,
          problem: "misread",
          weakness: "confusion",
          confusedWith: "pick on",
          noteZh: "当成了学会",
        },
      ],
    })
    expect(context.block).toContain("trouble before: Expression confusion (with “pick on”), misread, 当成了学会")
  })
})

describe("consultedFrom", () => {
  const context = buildLearnerContext(base)

  it("keeps only candidates, once each, and maps based_on ids to labels", () => {
    expect(
      consultedFrom(context, {
        saved_before: [
          { id: "unit:u4", relation: "confusable" },
          { id: "unit:zz", relation: "near" },
          { id: "unit:u4", relation: "near" },
          { id: "unit:u2", relation: "nonsense" },
        ],
        based_on: ["sense:pick up#1", "made-up"],
      }),
    ).toEqual({
      savedBefore: [
        { unitId: "u4", relation: "confusable" },
        { unitId: "u2", relation: "same_word" },
      ],
      basedOn: ["pick up (learned)"],
    })
  })

  it("maps a based_on id the model wrote without its prefix", () => {
    const labels = new Map([["unit:7f3c2a10-0000-4000-8000-000000000001", "get across (saved Dec 3)"]])
    expect(
      consultedFrom(
        { block: "", candidates: [], labels },
        { saved_before: [], based_on: ["7f3c2a10-0000-4000-8000-000000000001"] },
      ),
    ).toEqual({ savedBefore: [], basedOn: ["get across (saved Dec 3)"] })
  })

  it("returns null when the model consulted nothing", () => {
    expect(consultedFrom(context, { saved_before: [], based_on: [] })).toBeNull()
  })
})

describe("parseConsulted", () => {
  it("reads what consultedFrom stores and drops malformed entries", () => {
    expect(
      parseConsulted({ savedBefore: [{ unitId: "u1", relation: "near" }, { unitId: 3 }], basedOn: ["a", 1] }),
    ).toEqual({ savedBefore: [{ unitId: "u1", relation: "near" }], basedOn: ["a"] })
    expect(parseConsulted(null)).toBeNull()
    expect(parseConsulted({ savedBefore: [], basedOn: [] })).toBeNull()
  })
})

describe("resolveSavedBefore", () => {
  it("carries the text selected when saving, so the line marks it whatever the lemma's case", () => {
    const saved = unit({
      id: "u6",
      lemmaKey: "along those lines",
      sentenceText: "Along those lines, we shipped it.",
      selectedText: "Along those lines",
      senseZh: "类似地",
    })
    expect(
      resolveSavedBefore(
        { savedBefore: [{ unitId: "u6", relation: "near" }], basedOn: [] },
        { units: [saved], tiers: new Map<string, Tier>([[cardKey("along those lines", 0), "shaky"]]) },
      ),
    ).toEqual([
      {
        unitId: "u6",
        expression: "along those lines",
        relation: "near",
        senseZh: "类似地",
        sentenceText: "Along those lines, we shipped it.",
        selectedText: "Along those lines",
        tier: "shaky",
      },
    ])
  })

  it("drops a unit no longer saved and gives a card-less unit no tier", () => {
    expect(
      resolveSavedBefore(
        {
          savedBefore: [
            { unitId: "gone", relation: "same_word" },
            { unitId: "u4", relation: "confusable" },
          ],
          basedOn: [],
        },
        { units: [honestly], tiers: new Map() },
      ),
    ).toEqual([
      {
        unitId: "u4",
        expression: "honestly",
        relation: "confusable",
        senseZh: null,
        sentenceText: "Saved line for u4.",
        selectedText: null,
        tier: null,
      },
    ])
  })
})

describe("relatedRecords", () => {
  it("names the episode and the day in UTC+8", () => {
    const { records, labels } = relatedRecords(
      { ...base, units: [unit({ ...honestly, createdAt: "2026-11-11T17:00:00.000Z" }), here] },
      new Map([["other", "Meta’s Muse"]]),
    )
    expect(records).toEqual([
      {
        id: "unit:u4",
        text: "“honestly” — confusable — saved 2026-11-12 in 《Meta’s Muse》 from “Saved line for u4.”",
      },
    ])
    expect(labels.get("unit:u4")).toBe("honestly (saved Nov 12)")
  })
})

describe("learnerDayKey", () => {
  it("dates by UTC+8, so a save before 08:00 there is not the day before", () => {
    expect(learnerDayKey("2026-11-11T17:00:00.000Z")).toBe("2026-11-12")
    expect(learnerDayKey("2026-11-12T15:59:00.000Z")).toBe("2026-11-12")
  })
})

describe("basedOnLabels", () => {
  const labels = new Map([
    ["profile:28b3cfaf-0000-4000-8000-000000000002", "Expression confusion"],
    ["resave:7f3c2a10-0000-4000-8000-000000000001", "get across (saved again Dec 3)"],
    ["unit:7f3c2a10-0000-4000-8000-000000000001", "get across"],
    ["unit:9a1b2c3d-0000-4000-8000-000000000003", "pick on"],
    ["sense:pick up#1", "pick up (learned)"],
  ])

  it("matches a bare id to the record it was stripped from", () => {
    expect(
      basedOnLabels(["28b3cfaf-0000-4000-8000-000000000002", "9a1b2c3d-0000-4000-8000-000000000003"], labels),
    ).toEqual(["Expression confusion", "pick on"])
  })

  it("prefers the exact id, and a bare id takes the first record that shares it", () => {
    expect(basedOnLabels(["unit:7f3c2a10-0000-4000-8000-000000000001"], labels)).toEqual(["get across"])
    expect(basedOnLabels(["7f3c2a10-0000-4000-8000-000000000001"], labels)).toEqual(["get across (saved again Dec 3)"])
  })

  it("drops unknown ids, keeps each label once and at most four", () => {
    expect(
      basedOnLabels(
        [
          "made-up",
          "sense:pick up#1",
          "profile:28b3cfaf-0000-4000-8000-000000000002",
          "28b3cfaf-0000-4000-8000-000000000002",
          "unit:9a1b2c3d-0000-4000-8000-000000000003",
          "unit:7f3c2a10-0000-4000-8000-000000000001",
          "resave:7f3c2a10-0000-4000-8000-000000000001",
        ],
        labels,
      ),
    ).toEqual(["pick up (learned)", "Expression confusion", "pick on", "get across"])
  })
})

describe("passedOverFrom", () => {
  it("lists an expression given on three sentences and not saved, most given first", () => {
    const sentences = [
      ["be like", "prep for sth", "take-home"],
      ["Be like", "prep for", "take-home"],
      ["sb be like", "prep for"],
      ["be like"],
    ]
    expect(passedOverFrom(sentences, new Set())).toEqual([
      { lemmaKey: "be like", times: 4 },
      { lemmaKey: "prep for", times: 3 },
    ])
  })

  it("leaves out an expression that is saved now", () => {
    expect(passedOverFrom([["be like"], ["be like"], ["be like"]], new Set(["be like"]))).toEqual([])
  })

  it("counts a sentence once even when its analysis gave the expression twice", () => {
    expect(passedOverFrom([["be like", "Be like"], ["be like"]], new Set())).toEqual([])
  })
})
