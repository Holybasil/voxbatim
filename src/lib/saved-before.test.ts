import { describe, expect, it } from "vitest"

import type { ExpressionLink, LinkMap, Relation } from "@/lib/expression-links"
import { type SavedBefore, containsLemma, keepOnce, savedBeforeCount, savedBeforeOf } from "@/lib/saved-before"
import type { Unit } from "@/lib/units-store"

import { lemmaKey } from "../../shared/lemma-key.ts"

const LINE = { slug: "ep", sentenceText: "And if you are bending to fit into a role…" }

const unit = (id: string, lemma: string | null, patch: Partial<Unit> = {}): Unit => ({
  id,
  kind: "selection",
  slug: "other-ep",
  selectedText: lemma ?? "x",
  sentenceText: `Sentence ${id}.`,
  sentenceZh: null,
  enrich:
    lemma === null
      ? null
      : {
          lemmaKey: lemmaKey(lemma),
          lemmaDisplay: lemma,
          pos: "phrase",
          lexicalType: "phrase",
          senseZh: "义",
          searchPatterns: [],
        },
  senseNo: 1,
  sensePending: false,
  contentSource: "",
  contentUpdatedAt: "2026-11-01T00:00:00.000Z",
  createdAt: "2026-11-01T00:00:00.000Z",
  updatedAt: "2026-11-01T00:00:00.000Z",
  ...patch,
})

const link = (a: string, b: string, relation: Relation, rankForA: number | null = null): ExpressionLink => ({
  a,
  b,
  relation,
  noteForA: null,
  noteForB: null,
  rankForA,
  rankForB: null,
})

const card = (lemma: string) => ({ lemmaKey: lemmaKey(lemma), lemma })
const linked = (...links: ExpressionLink[]): LinkMap => ({ links })
const titles = (found: SavedBefore) => ({
  same: found.same.map(item => item.title),
  confusable: found.confusable.map(item => item.title),
  near: found.near.map(item => item.title),
})
const day = (n: number) => `2026-11-${String(n).padStart(2, "0")}T00:00:00.000Z`

describe("savedBeforeOf", () => {
  it("files saves of the same lemma, mixed-up ones and similar ones apart, and counts them all", () => {
    const units = [unit("1", "work through sth"), unit("2", "talk sth through"), unit("3", "sort out")]
    const links = linked(
      link("work through", "talk through", "confusable"),
      link("sort out", "work through", "near"),
      link("work through", "unsaved", "near"),
    )
    const found = savedBeforeOf(card("work through sth"), LINE, units, links)
    expect(titles(found)).toEqual({ same: ["work through sth"], confusable: ["talk sth through"], near: ["sort out"] })
    expect(savedBeforeCount(found)).toBe(3)
  })

  it("leaves out what was saved from this line, and keeps the same words said in another episode", () => {
    const units = [
      unit("here", "bend", LINE),
      unit("near-here", "stretch", LINE),
      unit("there", "bend", { ...LINE, slug: "other-ep" }),
    ]
    const found = savedBeforeOf(card("bend"), LINE, units, linked(link("bend", "stretch", "near")))
    expect(found.same.map(item => item.unit.id)).toEqual(["there"])
    expect(found.near).toEqual([])
  })

  it("lists every save of the same lemma, newest first, and a linked expression once, by its newest save", () => {
    const units = [
      unit("old", "bend", { createdAt: day(1) }),
      unit("new", "bend", { createdAt: day(9) }),
      unit("near-old", "flex", { createdAt: day(2) }),
      unit("near-new", "flex", { createdAt: day(8) }),
    ]
    const found = savedBeforeOf(card("bend"), LINE, units, linked(link("bend", "flex", "near")))
    expect(found.same.map(item => item.unit.id)).toEqual(["new", "old"])
    expect(found.near.map(item => item.unit.id)).toEqual(["near-new"])
  })

  it("shows at most four mixed-up and two similar ones, best rank first", () => {
    const names = ["p", "q", "r", "s", "t"]
    const units = names.flatMap(name => [unit(`c${name}`, `mix ${name}`), unit(`n${name}`, `like ${name}`)])
    const links = linked(
      ...names.flatMap((name, i) => [
        link("bend", `mix ${name}`, "confusable", 5 - i),
        link("bend", `like ${name}`, "near", 5 - i),
      ]),
    )
    expect(titles(savedBeforeOf(card("bend"), LINE, units, links))).toEqual({
      same: [],
      confusable: ["mix t", "mix s", "mix r", "mix q"],
      near: ["like t", "like s"],
    })
  })

  it("titles a save that only contains the expression with the words saved, after every save of the same lemma", () => {
    const units = [
      unit("same", "bend", { createdAt: day(1) }),
      unit("inside-old", "stretch oneself", { selectedText: "bending myself", createdAt: day(5) }),
      unit("inside-new", "stretch oneself", { selectedText: "stretching versus bending myself", createdAt: day(6) }),
    ]
    expect(titles(savedBeforeOf(card("bend"), LINE, units, linked())).same).toEqual([
      "bend",
      "stretching versus bending myself",
      "bending myself",
    ])
  })

  it("keeps a linked expression under its relation even when it also contains the card's, cut off or not", () => {
    const units = ["one", "two", "three"].map(word => unit(word, `the right way ${word}`))
    const links = linked(...units.map((item, i) => link("right way", item.enrich!.lemmaKey, "near", i)))
    const found = savedBeforeOf(card("the right way"), LINE, units, links)
    expect(titles(found)).toEqual({ same: [], confusable: [], near: ["the right way one", "the right way two"] })
  })

  it("passes over related and contrasting expressions, and saves without a lemma", () => {
    const units = [unit("1", "relax"), unit("2", "break"), unit("3", null)]
    const links = linked(link("bend", "relax", "related"), link("bend", "break", "contrast"))
    expect(savedBeforeCount(savedBeforeOf(card("bend"), LINE, units, links))).toBe(0)
  })
})

describe("keepOnce", () => {
  const find = (lemma: string, units: Unit[], ...links: ExpressionLink[]) => ({
    lemmaKey: lemmaKey(lemma),
    found: savedBeforeOf(card(lemma), LINE, units, linked(...links)),
  })

  it("keeps an expression two cards share on the one it is closest to, whichever comes first", () => {
    const units = [unit("1", "bend"), unit("2", "flex")]
    const near = link("bend", "stretch", "near")
    const [stretch, bend] = keepOnce([find("stretch", units, near), find("bend", units, near)])
    expect(stretch).toBeNull()
    expect(titles(bend!).same).toEqual(["bend"])
  })

  it("keeps it on the card with the same expression, not on one it only contains", () => {
    const units = [unit("1", "bend over backwards")]
    const [bend, whole] = keepOnce([find("bend", units), find("bend over backwards", units)])
    expect(bend).toBeNull()
    expect(titles(whole!).same).toEqual(["bend over backwards"])
  })

  it("keeps it on the upper card when both are as close, and leaves what they do not share", () => {
    const units = [unit("1", "flex"), unit("2", "arch")]
    const links = [link("bend", "flex", "near"), link("flex", "stretch", "near"), link("arch", "stretch", "confusable")]
    const [bend, stretch] = keepOnce([find("bend", units, ...links), find("stretch", units, ...links)])
    expect(titles(bend!).near).toEqual(["flex"])
    expect(titles(stretch!)).toEqual({ same: [], confusable: ["arch"], near: [] })
  })

  it("keeps it on the upper of two cards with the same expression", () => {
    const bend = find("bend", [unit("1", "bend")])
    expect(keepOnce([bend, bend])).toEqual([bend.found, null])
  })

  it("hands back a card with nothing saved as it is", () => {
    const none = find("bend", [])
    expect(keepOnce([none])).toEqual([none.found])
  })
})

describe("containsLemma", () => {
  it("finds the lemma's words in a row, whatever their endings", () => {
    expect(containsLemma("stretching versus bending myself", "bend")).toBe(true)
    expect(containsLemma("for the vast majority of cases", "the vast majority of sth")).toBe(true)
    expect(containsLemma("tenured", "tenure")).toBe(true)
    expect(containsLemma("the right and only way", "the right way")).toBe(false)
  })

  it("never matches inside a word", () => {
    expect(containsLemma("a suspended bender", "bend")).toBe(false)
  })

  it("needs a word that carries meaning", () => {
    expect(containsLemma("came out and launched", "come out")).toBe(false)
    expect(containsLemma("the kind of the vernacular of", "kind of")).toBe(false)
    expect(containsLemma("taken on", "sb's take on sth")).toBe(false)
  })

  it("leaves out one word that takes an object, whose bare form says too little", () => {
    expect(containsLemma("at the same time", "time sth")).toBe(false)
  })
})
