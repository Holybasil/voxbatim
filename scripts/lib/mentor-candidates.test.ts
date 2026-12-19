import assert from "node:assert/strict"
import { describe, it } from "node:test"

import { dayKey } from "../../shared/day.ts"
import { tokensOf } from "./library-matches.ts"
import { PRACTISE_MAX, findSentences, isSettled, locateForm, rankPractise, recentMisses } from "./mentor-candidates.ts"
import { cardKey } from "./tiers.ts"

describe("dayKey", () => {
  it("is the calendar day in UTC+8, so a 03:17 run is that morning's date", () => {
    assert.equal(dayKey(new Date("2026-11-20T19:17:00Z")), "2026-11-21")
    assert.equal(dayKey(new Date("2026-11-21T15:59:00Z")), "2026-11-21")
  })
})

describe("recentMisses", () => {
  const attempt = (sessionId, grade, lemmaKey = "pick up", senseNo = 1) => ({ sessionId, grade, lemmaKey, senseNo })

  const week = { start: "2026-11-16", end: "2026-11-22" }

  it("counts distinct learning days an Again was given in the week, both ends included", () => {
    const misses = recentMisses(
      [
        attempt("2026-11-20", 1),
        attempt("2026-11-20", 1),
        attempt("2026-11-16", 1),
        attempt("2026-11-22", 1),
        attempt("2026-11-15", 1),
        attempt("2026-11-23", 1),
      ],
      week,
    )
    assert.deepEqual(misses.get(cardKey("pick up", 1)), ["2026-11-16", "2026-11-20", "2026-11-22"])
  })

  it("ignores passing grades", () => {
    assert.equal(recentMisses([attempt("2026-11-20", 2)], week).size, 0)
  })
})

describe("isSettled", () => {
  const tiers = new Map([
    ["a", "sticking"],
    ["b", "shaky"],
    ["c", "learned"],
  ])
  it("is not missed in the week and at least sticking", () => {
    assert.equal(isSettled("a", new Map(), tiers), true)
    assert.equal(isSettled("c", new Map([["c", ["2026-11-20"]]]), tiers), false)
    assert.equal(isSettled("b", new Map(), tiers), false)
    assert.equal(isSettled("unknown", new Map(), tiers), false)
  })
})

describe("rankPractise", () => {
  const k = (lemma, sense = 0) => cardKey(lemma, sense)
  const units = [
    { lemmaKey: "to be fair", senseNo: 0, slug: "a" },
    { lemmaKey: "to be fair", senseNo: 0, slug: "b" },
    { lemmaKey: "pick up", senseNo: 1, slug: "a" },
    { lemmaKey: "i'd argue", senseNo: 0, slug: "c" },
    { lemmaKey: "honestly", senseNo: 0, slug: "c" },
    { lemmaKey: "kind of", senseNo: 0, slug: "c" },
    { lemmaKey: "gone", senseNo: 0, slug: "c" },
  ]
  const names = new Map([
    [k("to be fair"), "to be fair"],
    [k("pick up", 1), "pick up"],
    [k("i'd argue"), "I'd argue"],
    [k("honestly"), "honestly"],
    [k("kind of"), "kind of"],
  ])
  const entry = (id, lemmaKey, senseNo, spoken, problem, weakness, confusedWith: string | null = null) => ({
    id,
    kind: "expression",
    lemmaKey,
    senseNo,
    spoken,
    problem,
    weakness,
    confusedWith,
  })
  const profile = [
    entry("p-fair", "to be fair", 0, true, "misread", "nuance"),
    entry("p-pick", "pick up", 1, false, "misread", "confusion", "pick out"),
    entry("p-honest", "honestly", 0, true, "missed", "not_remembered"),
    entry("p-argue", "i'd argue", 0, false, "not_understood", "literal"),
    entry("p-kind", "kind of", 0, true, null, null),
    entry("p-gone", "gone", 0, true, "missed", null),
    { id: "pat-hedge", kind: "pattern", noteZh: "旧的", members: [{ lemmaKey: "to be fair", senseNo: 0 }] },
  ]
  const tiers = new Map([
    [k("to be fair"), "shaky"],
    [k("pick up", 1), "learned"],
    [k("honestly"), "sticking"],
    [k("kind of"), "learned"],
  ])
  const misses = new Map([
    [k("i'd argue"), ["2026-11-12", "2026-11-19"]],
    [k("pick up", 1), ["2026-11-20"]],
    [k("kind of"), ["2026-11-20"]],
  ])
  const ranked = rankPractise({
    profile,
    misses,
    tiers,
    units,
    links: [{ lemmaA: "pick up", lemmaB: "to be fair", relation: "confusable" }],
    names,
  })

  it("puts recent misses first, then common in conversation, then saved in more episodes", () => {
    assert.deepEqual(
      ranked.map(row => row.profileId),
      ["p-argue", "p-pick", "p-fair"],
    )
  })

  it("takes only unmastered expressions with a weakness, never a pattern or a settled one", () => {
    for (const id of ["p-kind", "p-gone", "pat-hedge", "p-honest"])
      assert.ok(!ranked.some(row => row.profileId === id), id)
  })

  it("carries the weakness, what it was confused with, the reasons and the days missed", () => {
    assert.deepEqual(ranked[1], {
      kind: "expression",
      profileId: "p-pick",
      lemmaKey: "pick up",
      senseNo: 1,
      weakness: "confusion",
      confusedWith: "pick out",
      reasons: ["Missed once in review", "Easy to mix up with to be fair"],
      missedOn: ["2026-11-20"],
    })
  })

  it("lists two more than the card holds, for the ones whose questions do not come out", () => {
    const many = Array.from({ length: 9 }, (_, i) => ({ lemmaKey: `w${i}`, senseNo: 0, slug: "a" }))
    const result = rankPractise({
      profile: many.map((unit, i) => entry(`p${i}`, unit.lemmaKey, 0, false, "missed", "context")),
      misses: new Map(),
      tiers: new Map(),
      units: many,
      links: [],
      names: new Map(),
    })
    assert.equal(result.length, PRACTISE_MAX + 2)
  })
})

describe("locateForm", () => {
  it("returns the span as written, curly apostrophes and case included", () => {
    assert.equal(locateForm("Well, I’d argue that’s fine.", "i'd argue"), "I’d argue")
    assert.equal(locateForm("She picked it up.", "picked up"), null)
    assert.equal(locateForm("He was upbeat.", "up"), null)
  })
})

describe("findSentences", () => {
  const lines = [
    { slug: "a", text: "To be fair, that was a long way to go for a sandwich and a coffee." },
    { slug: "a", text: "To be fair, yes." },
    { slug: "b", text: "And to be fair to him, he did call ahead before we arrived at the station." },
    { slug: "b", text: "Mine: to be fair, the saved one, which is long enough to count as a good line." },
  ].map(line => ({ ...line, tokens: tokensOf(line.text) }))

  it("skips excluded lines, prefers usable lengths, and spreads across episodes", () => {
    const found = findSentences(lines, ["to be fair"], {
      exclude: new Set([`b\u0000${lines[3].text}`]),
      limit: 2,
    })
    assert.deepEqual(
      found.map(hit => [hit.slug, hit.span]),
      [
        ["b", "to be fair"],
        ["a", "To be fair"],
      ],
    )
  })
})

describe("findSentences, one per episode", () => {
  it("never takes a second line from the same episode", () => {
    const line = (slug, text) => ({
      slug,
      text,
      tokens: text
        .toLowerCase()
        .replace(/[^a-z ]/g, "")
        .split(" "),
    })
    const lines = [
      line("a", "To be fair, that was a long and winding meeting we had there."),
      line("a", "To be fair, nobody expected the launch to go so smoothly at all."),
      line("b", "To be fair, the numbers were never really going to add up."),
    ]
    const found = findSentences(lines, ["to be fair"], { exclude: new Set(), limit: 3, distinct: true })
    assert.deepEqual(
      found.map(hit => hit.slug),
      ["a", "b"],
    )
  })
})
