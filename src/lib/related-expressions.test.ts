import { describe, expect, it } from "vitest"

import type { ExpressionLink, LinkMap, Relation } from "@/lib/expression-links"
import {
  type ExpressionEntry,
  type PlacedLanes,
  type Related,
  emptyRelated,
  entryOf,
  intoLanes,
  placedLanes,
  presentRelations,
  recordsMatch,
  relatedOf,
  relatedShape,
  resolveEntry,
  visibleStack,
} from "@/lib/related-expressions"
import type { Unit, UnitEnrich } from "@/lib/units-store"

const enrich = (lemmaKey: string): UnitEnrich => ({
  lemmaKey,
  lemmaDisplay: lemmaKey.toUpperCase(),
  pos: "phrase",
  lexicalType: "phrase",
  senseZh: "义",
  searchPatterns: [lemmaKey],
})

const unit = (id: string, lemmaKey: string | null, createdAt = "2026-11-01T00:00:00.000Z"): Unit => ({
  id,
  kind: lemmaKey ? "selection" : "sentence",
  slug: "ep",
  selectedText: lemmaKey,
  sentenceText: `Sentence ${id}.`,
  sentenceZh: null,
  enrich: lemmaKey ? enrich(lemmaKey) : null,
  senseNo: 1,
  sensePending: false,
  contentSource: "",
  contentUpdatedAt: "2026-11-01T00:00:00.000Z",
  createdAt,
  updatedAt: createdAt,
})

const link = (a: string, b: string, relation: Relation, extra: Partial<ExpressionLink> = {}): ExpressionLink => ({
  a,
  b,
  relation,
  noteForA: `${b} for ${a}`,
  noteForB: `${a} for ${b}`,
  rankForA: null,
  rankForB: null,
  ...extra,
})

const MAP: LinkMap = {
  links: [
    link("a", "b", "near"),
    link("a", "c", "confusable"),
    link("a", "gone", "near"),
    link("a", "a", "near"),
    link("a", "d", "contrast"),
    link("a", "e", "related"),
    link("b", "c", "near"),
  ],
}

const UNITS = [
  unit("a1", "a"),
  unit("b1", "b"),
  unit("b2", "b", "2026-11-09T00:00:00.000Z"),
  unit("c1", "c"),
  unit("d1", "d"),
  unit("e1", "e"),
]

const keys = (related: Related) =>
  Object.fromEntries(Object.entries(related).map(([k, v]) => [k, v.map(r => r.lemmaKey)]))

describe("relatedOf", () => {
  it("files each neighbour under its own relation, both ends in the collection, never itself", () => {
    expect(keys(relatedOf("a", UNITS, MAP))).toEqual({
      near: ["b"],
      related: ["e"],
      confusable: ["c"],
      contrast: ["d"],
    })
  })

  it("needs no theme: any saved neighbour counts", () => {
    expect(keys(relatedOf("c", UNITS, MAP))).toEqual({ near: ["b"], related: [], confusable: ["a"], contrast: [] })
  })

  it("carries every unit of a neighbour and names it by the newest", () => {
    const [b] = relatedOf("a", UNITS, MAP).near
    expect(b.units.map(u => u.id)).toEqual(["b1", "b2"])
    expect(b.label).toBe("B")
  })

  it("takes the note written for the side being looked at", () => {
    expect(relatedOf("a", UNITS, MAP).near[0].note).toBe("b for a")
    expect(relatedOf("b", UNITS, MAP).near.find(r => r.lemmaKey === "a")?.note).toBe("a for b")
  })

  it("shows at most four per relation, the side's own ranks first, unranked last, newest save first", () => {
    const others = ["p", "q", "r", "s", "t", "u"]
    const map: LinkMap = {
      links: [
        link("a", "p", "near", { rankForA: 3 }),
        link("a", "q", "near", { rankForA: 1, rankForB: 9 }),
        link("a", "r", "near"),
        link("a", "s", "near", { rankForA: 2 }),
        link("a", "t", "near"),
        link("a", "u", "near", { rankForA: 5, rankForB: 1 }),
      ],
    }
    const units = [unit("a1", "a"), ...others.map(key => unit(`${key}1`, key))]
    expect(relatedOf("a", units, map).near.map(r => r.lemmaKey)).toEqual(["q", "s", "p", "u"])
    expect(relatedOf("u", units, map).near.map(r => r.lemmaKey)).toEqual(["a"])
    const fewer = [
      unit("r1", "r", "2026-11-02T00:00:00.000Z"),
      unit("s1", "s"),
      unit("t1", "t", "2026-11-09T00:00:00.000Z"),
    ]
    expect(relatedOf("a", fewer, map).near.map(r => r.lemmaKey)).toEqual(["s", "t", "r"])
  })

  it("is empty for an expression with no links", () => {
    expect(relatedOf("zzz", UNITS, MAP)).toEqual(emptyRelated())
  })
})

describe("intoLanes", () => {
  it("puts each block, in order, into the lane that is shorter so far", () => {
    expect(intoLanes(["near", "related", "confusable", "contrast"], [300, 100, 100, 100], 12)).toEqual([
      ["near"],
      ["related", "confusable", "contrast"],
    ])
    expect(intoLanes(["near", "related", "confusable"], [100, 300, 100], 12)).toEqual([
      ["near", "confusable"],
      ["related"],
    ])
  })

  it("starts on the left and breaks a tie to the left", () => {
    expect(intoLanes(["near"], [400], 12)).toEqual([["near"], []])
    expect(intoLanes(["near", "related", "confusable"], [100, 100, 50], 12)).toEqual([
      ["near", "confusable"],
      ["related"],
    ])
  })

  it("counts the gap under every block in a lane", () => {
    expect(intoLanes(["near", "related", "confusable", "contrast"], [200, 100, 95, 50], 12)).toEqual([
      ["near", "contrast"],
      ["related", "confusable"],
    ])
    expect(intoLanes(["near", "related", "confusable", "contrast"], [200, 100, 95, 50], 0)).toEqual([
      ["near"],
      ["related", "confusable", "contrast"],
    ])
  })

  it("is empty with no blocks", () => {
    expect(intoLanes([], [], 12)).toEqual([[], []])
  })
})

describe("placedLanes", () => {
  const item = (lemmaKey: string) => ({ lemmaKey, label: lemmaKey, note: null, units: [] })
  const related: Related = {
    ...emptyRelated(),
    near: [item("a"), item("b"), item("c")],
    confusable: [item("d")],
    contrast: [item("e")],
  }

  const shapeOf = (value: Related) => relatedShape(value, presentRelations(value))
  const lanesOf = (value: Related, wide: boolean, placed: PlacedLanes | undefined) => {
    const present = presentRelations(value)
    const sizes = present.map(relation => value[relation].length)
    return placedLanes(present, sizes, relatedShape(value, present), wide, placed)
  }

  it("lists the relations that have neighbours, in fixed order", () => {
    expect(presentRelations(related)).toEqual(["near", "confusable", "contrast"])
    expect(presentRelations(emptyRelated())).toEqual([])
  })

  it("keys the shape by lemma only, not label, note or units", () => {
    const relabelled = { ...item("a"), label: "A", note: "x" }
    expect(shapeOf({ ...related, near: [relabelled, item("b"), item("c")] })).toBe(shapeOf(related))
  })

  it("changes the shape when a lemma or relation changes", () => {
    const shape = shapeOf(related)
    const variants: Related[] = [
      { ...related, near: [item("a"), item("b"), item("c"), item("f")] },
      { ...related, near: [item("a"), item("b")] },
      { ...related, near: [item("b"), item("a"), item("c")] },
      { ...related, near: [item("a"), item("b"), item("x")] },
      { ...related, confusable: [], related: [item("d")] },
      { ...related, contrast: [] },
    ]
    for (const variant of variants) expect(shapeOf(variant)).not.toBe(shape)
  })

  it("is one lane when narrow or with a single block", () => {
    expect(lanesOf(related, false, undefined)).toEqual([["near", "confusable", "contrast"]])
    expect(lanesOf({ ...emptyRelated(), near: [item("a")] }, true, undefined)).toEqual([["near"]])
  })

  it("reuses stored lanes while the shape matches", () => {
    const placed = { shape: shapeOf(related), lanes: [["near", "confusable", "contrast"] as Relation[], []] }
    expect(lanesOf(related, true, placed)).toBe(placed.lanes)
  })

  it("estimates from item counts when nothing matching is stored", () => {
    const estimate = [["near"], ["confusable", "contrast"]]
    expect(lanesOf(related, true, undefined)).toEqual(estimate)
    expect(
      lanesOf(related, true, { shape: shapeOf({ ...emptyRelated(), near: [item("a")] }), lanes: [["near"], []] }),
    ).toEqual(estimate)
  })
})

describe("visibleStack", () => {
  const stack: ExpressionEntry[] = [
    { unitId: "a1", lemmaKey: "a", via: null },
    { unitId: "b2", lemmaKey: "b", via: "near" },
    { unitId: "c1", lemmaKey: "c", via: "confusable" },
  ]

  it("drops every layer whose expression is gone", () => {
    const left = UNITS.filter(u => u.id !== "c1" && u.id !== "a1")
    expect(visibleStack(stack, left).map(e => e.unitId)).toEqual(["b2"])
  })

  it("is empty once nothing is left, which closes the dialog", () => {
    expect(visibleStack(stack, [])).toEqual([])
  })

  it("keeps a layer whose unit went but whose expression is still saved from another line", () => {
    const left = UNITS.filter(u => u.id !== "b2")
    expect(resolveEntry(stack[1], left)?.id).toBe("b1")
    expect(visibleStack(stack, left)).toHaveLength(3)
  })

  it("drops an old whole-sentence unit once it is gone", () => {
    expect(visibleStack([{ unitId: "s", lemmaKey: null, via: null }], UNITS)).toEqual([])
  })
})

describe("recordsMatch", () => {
  const run1 = { ...unit("r1", "run", "2026-11-01T00:00:00.000Z"), senseNo: 1 }
  const run2 = { ...unit("r2", "run", "2026-11-02T00:00:00.000Z"), senseNo: 2 }
  const run1Later = { ...unit("r3", "run", "2026-11-05T00:00:00.000Z"), senseNo: 1 }

  it("finds a saved expression by its id and a reviewed one by its word and sense", () => {
    expect(recordsMatch({ unitId: "r2" }, [run1, run2], "ok")).toEqual({ kind: "unit", unit: run2 })
    expect(recordsMatch({ lemmaKey: "run", senseNo: 2 }, [run1, run2], "ok")).toEqual({ kind: "unit", unit: run2 })
    expect(recordsMatch({ lemmaKey: "run", senseNo: 1 }, [run1, run2], "ok")).toEqual({ kind: "unit", unit: run1 })
  })

  it("takes the newest when one sense was saved more than once", () => {
    expect(recordsMatch({ lemmaKey: "run", senseNo: 1 }, [run1, run1Later, run2], "ok")).toEqual({
      kind: "unit",
      unit: run1Later,
    })
  })

  it("calls an expression gone only once the collection has answered without it", () => {
    expect(recordsMatch({ unitId: "x" }, [run1], "ok")).toEqual({ kind: "gone" })
    expect(recordsMatch({ lemmaKey: "run", senseNo: 3 }, [run1, run2], "ok")).toEqual({ kind: "gone" })
    expect(recordsMatch({ unitId: "x" }, [], null)).toEqual({ kind: "unknown" })
    expect(recordsMatch({ lemmaKey: "run", senseNo: 3 }, [run1], "unreachable")).toEqual({ kind: "unknown" })
  })

  it("names the entry the dialog opens on", () => {
    expect(entryOf(run2)).toEqual({ unitId: "r2", lemmaKey: "run", via: null })
    expect(entryOf(unit("s", null))).toEqual({ unitId: "s", lemmaKey: null, via: null })
  })
})
