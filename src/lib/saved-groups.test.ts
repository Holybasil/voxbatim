import { describe, expect, it } from "vitest"

import { describeLineRemoval, freezeOrder, groupBySentence } from "@/lib/saved-groups"
import type { Unit } from "@/lib/units-store"

const SENTENCE = "So you get this nice separation of concerns where you're keeping up with the frontier."

const unit = (over: Partial<Unit>): Unit => ({
  id: "x",
  kind: "sentence",
  slug: "ep",
  selectedText: null,
  sentenceText: SENTENCE,
  sentenceZh: null,
  enrich: null,
  senseNo: 1,
  sensePending: false,
  contentSource: "",
  contentUpdatedAt: "2026-07-29T10:00:00.000Z",
  createdAt: "2026-11-01T00:00:00.000Z",
  updatedAt: "2026-11-01T00:00:00.000Z",
  ...over,
})

describe("groupBySentence", () => {
  it("puts a sentence and the expressions saved from it on one card", () => {
    const groups = groupBySentence([
      unit({ id: "s", sentenceZh: "译文" }),
      unit({ id: "e2", kind: "selection", selectedText: "keeping up with" }),
      unit({ id: "e1", kind: "selection", selectedText: "separation of concerns" }),
    ])
    expect(groups).toHaveLength(1)
    expect(groups[0].sentence?.id).toBe("s")
    expect(groups[0].lead.id).toBe("s")
    expect(groups[0].sentenceZh).toBe("译文")
    expect(groups[0].expressions.map(e => e.id)).toEqual(["e1", "e2"])
  })

  it("leads with the first expression when the sentence itself was not saved", () => {
    const [group] = groupBySentence([
      unit({ id: "e2", kind: "selection", selectedText: "keeping up with" }),
      unit({ id: "e1", kind: "selection", selectedText: "separation of concerns", sentenceZh: "快照" }),
    ])
    expect(group.sentence).toBeNull()
    expect(group.lead.id).toBe("e1")
    expect(group.sentenceZh).toBe("快照")
  })

  it("keeps the same sentence in two episodes apart", () => {
    expect(groupBySentence([unit({ id: "a" }), unit({ id: "b", slug: "other" })])).toHaveLength(2)
  })

  it("orders cards by the newest save on each", () => {
    const groups = groupBySentence([
      unit({ id: "old", sentenceText: "Old one.", createdAt: "2026-10-01T00:00:00.000Z" }),
      unit({ id: "s", createdAt: "2026-10-02T00:00:00.000Z" }),
      unit({ id: "e", kind: "selection", selectedText: "keeping up with", createdAt: "2026-11-05T00:00:00.000Z" }),
    ])
    expect(groups.map(g => g.lead.id)).toEqual(["s", "old"])
    expect(groups[0].savedAt).toBe("2026-11-05T00:00:00.000Z")
  })
})

describe("describeLineRemoval", () => {
  const expression = (id: string, selectedText: string, lemmaDisplay?: string) =>
    unit({
      id,
      kind: "selection",
      selectedText,
      enrich: lemmaDisplay
        ? { lemmaKey: lemmaDisplay, lemmaDisplay, pos: "phrase", lexicalType: "idiom", senseZh: "", searchPatterns: [] }
        : null,
    })

  it("warns that every expression on the line goes with it, without naming them", () => {
    const warning = {
      title: "Remove this line?",
      description: "All its expressions will be removed as well, from your collection and review. Please be careful.",
    }
    expect(describeLineRemoval([expression("a", "keeping up with")])).toEqual(warning)
    expect(describeLineRemoval([expression("a", "in that"), expression("b", "as in conflict as")])).toEqual(warning)
  })

  it("says a whole line cannot be saved again", () => {
    expect(describeLineRemoval([unit({ id: "s" })])).toEqual({
      title: "Remove this line?",
      description: "Whole lines can't be saved any more, so this line can't be saved again. Please be careful.",
    })
  })

  it("says both when a whole line has expressions", () => {
    expect(describeLineRemoval([unit({ id: "s" }), expression("a", "keeping up with")])).toEqual({
      title: "Remove this line?",
      description:
        "All its expressions will be removed as well, from your collection and review. Whole lines can't be saved any more, so this line can't be saved again. Please be careful.",
    })
  })
})

describe("freezeOrder", () => {
  const at = (day: number) => `2026-11-${String(day).padStart(2, "0")}T00:00:00.000Z`
  const groupsOf = (units: Unit[]) => groupBySentence(units)

  it("keeps the order a visit first saw when a card gains a newer save", () => {
    const before = groupsOf([
      unit({ id: "a", sentenceText: "A.", createdAt: at(1) }),
      unit({ id: "b", sentenceText: "B.", createdAt: at(2) }),
    ])
    const first = freezeOrder(before, new Map())
    expect(first.ordered.map(g => g.lead.id)).toEqual(["b", "a"])

    const after = groupsOf([
      unit({ id: "a", sentenceText: "A.", createdAt: at(1) }),
      unit({ id: "a2", kind: "selection", selectedText: "A", sentenceText: "A.", createdAt: at(9) }),
      unit({ id: "b", sentenceText: "B.", createdAt: at(2) }),
    ])
    const second = freezeOrder(after, first.seen)
    expect(second.ordered.map(g => g.sentenceText)).toEqual(["B.", "A."])
    expect(second.seen).toBe(first.seen)
  })

  it("places a card it has not seen by its own newest save, and remembers it", () => {
    const seen = freezeOrder(groupsOf([unit({ id: "a", sentenceText: "A.", createdAt: at(5) })]), new Map()).seen
    const next = freezeOrder(
      groupsOf([
        unit({ id: "a", sentenceText: "A.", createdAt: at(5) }),
        unit({ id: "new", sentenceText: "New.", createdAt: at(3) }),
        unit({ id: "newest", sentenceText: "Newest.", createdAt: at(8) }),
      ]),
      seen,
    )
    expect(next.ordered.map(g => g.sentenceText)).toEqual(["Newest.", "A.", "New."])
    expect(next.seen.size).toBe(3)
  })

  it("never forgets a card that went away, and returns the same group objects", () => {
    const groups = groupsOf([unit({ id: "a", sentenceText: "A.", createdAt: at(1) })])
    const { seen } = freezeOrder(
      groupsOf([...[unit({ id: "a", sentenceText: "A.", createdAt: at(1) })], unit({ id: "b", sentenceText: "B." })]),
      new Map(),
    )
    const result = freezeOrder(groups, seen)
    expect(result.seen.size).toBe(2)
    expect(result.ordered[0]).toBe(groups[0])
  })
})
