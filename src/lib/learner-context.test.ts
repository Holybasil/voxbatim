import { describe, expect, it } from "vitest"

import {
  type ContextUnit,
  MAX_CANDIDATES,
  basedOnLabels,
  buildLearnerContext,
  learnerDayKey,
  passedOverFrom,
  relatedRecords,
} from "./learner-context"
import type { Tier } from "./review-history"
import { cardKey } from "./review-plan"

const unit = (over: Partial<ContextUnit> & Pick<ContextUnit, "id" | "lemmaKey">): ContextUnit => ({
  slug: "other",
  sentenceText: `Saved line for ${over.id}.`,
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

  it("lists every expression passed over, whether or not it appears in the sentence", () => {
    const context = buildLearnerContext({
      ...base,
      sentence: "Nothing saved here.",
      passedOver: [
        { lemmaKey: "be like", times: 8 },
        { lemmaKey: "prep for", times: 3 },
      ],
    })
    expect(context.block).toBe(
      "<passed_over>\n“be like” — given on 8 sentences, not saved\n“prep for” — given on 3 sentences, not saved\n</passed_over>",
    )
  })

  it("puts the passed-over list after what was saved", () => {
    const block = buildLearnerContext({ ...base, passedOver: [{ lemmaKey: "be like", times: 3 }] }).block!
    expect(block.indexOf("</saved_here>")).toBeLessThan(block.indexOf("<passed_over>"))
  })

  it("returns no block when there is nothing to say", () => {
    expect(buildLearnerContext({ ...base, sentence: "Nothing saved here." }).block).toBeNull()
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

describe("relatedRecords", () => {
  it("holds other senses of the same word and linked expressions, never the line's own save", () => {
    expect(relatedRecords(base, new Map()).records.map(({ id, text }) => [id, text.split(" — ")[1]])).toEqual([
      ["unit:u1", "same_word"],
      ["unit:u2", "same_word"],
      ["unit:u4", "confusable"],
    ])
  })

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

describe("a follow-up question", () => {
  const goAfter = unit({ id: "u6", lemmaKey: "go after", lemmaDisplay: "go after sth", searchPatterns: ["go after"] })
  const beAfter = unit({ id: "u7", lemmaKey: "be after", lemmaDisplay: "be after sth" })
  const asked = {
    ...base,
    units: [...base.units, goAfter, beAfter],
    links: [...base.links, { lemmaA: "be after", lemmaB: "go after", relation: "near" as const }],
    question: "这里和go after有什么区别",
  }
  const idsOf = (input: Parameters<typeof relatedRecords>[0]) =>
    relatedRecords(input, new Map()).records.map(record => record.id)

  it("puts what it names first, then what that is linked to, ahead of what the sentence brings", () => {
    const sentenceOnly = idsOf({ ...asked, question: undefined })
    expect(sentenceOnly).not.toContain("unit:u6")
    expect(idsOf(asked)).toEqual(["unit:u6", "unit:u7", ...sentenceOnly])
  })

  it("keeps what it names when the sentence alone fills the list", () => {
    const crowd = Array.from({ length: MAX_CANDIDATES + 5 }, (_, i) => unit({ ...honestly, id: `h${i}` }))
    const ids = idsOf({ ...asked, units: [...crowd, ...asked.units] })
    expect(ids).toHaveLength(MAX_CANDIDATES)
    expect(ids.slice(0, 3)).toEqual(["unit:u6", "unit:u7", "unit:h0"])
  })

  it("adds nothing when it names nothing saved", () => {
    expect(idsOf({ ...asked, question: "和 venue 有什么区别" })).toEqual(idsOf({ ...asked, question: undefined }))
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
