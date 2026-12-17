import assert from "node:assert/strict"
import { describe, it } from "node:test"

import { chooseNext, listCandidates, listRef, nextRotation, offListChoices } from "./next-step.mjs"

const list = {
  overviewId: "ov-1",
  practise: [
    { profileId: "p1", kind: "expression", key: "pick up#1", title: "pick up", weakness: "literal" },
    { profileId: "pat", kind: "pattern", key: null, title: null, weakness: null },
    { profileId: "p2", kind: "expression", key: "kind of#0", title: "kind of", weakness: "nuance" },
  ],
  shadow: [{ word: "curious" }, { word: "candidate" }],
}
const none = { rows: new Set(), words: new Set() }
const day = (over = {}) => ({ missed: new Set(), dark: new Set(), ...over })

describe("listCandidates", () => {
  it("finds the item on the list met and missed today, expressions before words, skipping a pattern row", () => {
    const found = listCandidates({
      list,
      done: none,
      day: day({ missed: new Set(["kind of#0"]), dark: new Set(["curious"]) }),
    })
    assert.deepEqual(found.missed, {
      kind: "expression",
      profileId: "p2",
      key: "kind of#0",
      title: "kind of",
      weakness: "nuance",
    })
  })

  it("passes over what is done, and gives the next item not done", () => {
    const found = listCandidates({
      list,
      done: { rows: new Set(["p1", "p2"]), words: new Set(["curious"]) },
      day: day(),
    })
    assert.equal(found.missed, null)
    assert.deepEqual(found.next, { kind: "shadow", word: "candidate" })
  })

  it("rests an item shown on either of the two days before, and comes back to the first when all have been", () => {
    const rested = listCandidates({ list, done: none, day: day(), recent: new Set(["p:p1", "p:p2"]) })
    assert.deepEqual(rested.next, { kind: "shadow", word: "curious" })
    const all = new Set(["p:p1", "p:p2", "w:curious", "w:candidate"])
    assert.equal(listCandidates({ list, done: none, day: day(), recent: all }).next.profileId, "p1")
    assert.equal(listRef({ kind: "shadow", word: "curious" }), "w:curious")
  })

  it("still names a rested item that was missed again today", () => {
    const found = listCandidates({
      list,
      done: none,
      day: day({ missed: new Set(["pick up#1"]) }),
      recent: new Set(["p:p1"]),
    })
    assert.equal(found.missed.profileId, "p1")
  })

  it("has nothing with no list, or a list all done", () => {
    assert.deepEqual(listCandidates({ list: null, done: none, day: day() }), { missed: null, next: null })
    const all = { rows: new Set(["p1", "p2"]), words: new Set(["curious", "candidate"]) }
    assert.deepEqual(listCandidates({ list, done: all, day: day() }), { missed: null, next: null })
  })
})

describe("offListChoices", () => {
  it("lists today's misses and still-unclear words that are not on the list", () => {
    const choices = offListChoices({
      day: day({ missed: new Set(["pick up#1", "gone#0"]), dark: new Set(["curious", "manager"]) }),
      list,
      titles: new Map([["gone#0", "gone"]]),
    })
    assert.deepEqual(choices, [
      { kind: "expression", key: "gone#0", title: "gone" },
      { kind: "shadow", word: "manager" },
    ])
  })
})

describe("chooseNext", () => {
  const candidates = { missed: null, next: { kind: "shadow", word: "candidate" } }
  const off = [{ kind: "expression", key: "gone#0", title: "gone" }]

  it("takes the list item missed today, whatever the model picked off the list", () => {
    const missed = { kind: "expression", profileId: "p2", key: "kind of#0", title: "kind of", weakness: "nuance" }
    assert.deepEqual(chooseNext({ candidates: { ...candidates, missed }, off, picked: "gone#0" }), {
      from: "list",
      item: missed,
    })
  })

  it("takes the model's pick off the list when it is one of the choices, else the next on the list", () => {
    assert.deepEqual(chooseNext({ candidates, off, picked: "gone#0" }), { from: "off", item: off[0] })
    assert.deepEqual(chooseNext({ candidates, off, picked: "made up" }), { from: "list", item: candidates.next })
    assert.deepEqual(chooseNext({ candidates, off, picked: "" }), { from: "list", item: candidates.next })
  })

  it("has no next step when nothing is left", () => {
    assert.equal(chooseNext({ candidates: { missed: null, next: null }, off: [], picked: "" }), null)
  })
})

describe("nextRotation", () => {
  it("rests what the two days before showed, forgets the days being written again, and learns each day as it is written", () => {
    const rotation = nextRotation(
      [
        { day: "2026-12-06", item: { kind: "shadow", word: "candidate" } },
        { day: "2026-12-07", item: { kind: "expression", profileId: "p9" } },
        { day: "2026-12-05", item: { kind: "expression", profileId: null } },
      ],
      ["2026-12-07"],
    )
    assert.deepEqual([...rotation.recent("2026-12-08")], ["w:candidate"])
    assert.deepEqual([...rotation.recent("2026-12-06")], [])
    rotation.mark("2026-12-07", { kind: "expression", profileId: "p1" })
    assert.deepEqual([...rotation.recent("2026-12-08")], ["p:p1", "w:candidate"])
    assert.deepEqual([...rotation.recent("2026-12-09")], ["p:p1"])
    rotation.mark("2026-12-08", null)
    assert.deepEqual([...rotation.recent("2026-12-10")], [])
  })
})
