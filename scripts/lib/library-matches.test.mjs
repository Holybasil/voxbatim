import assert from "node:assert/strict"
import { describe, it } from "node:test"

import { RARE_WORD_MAX, buildIndex, findMatches, matchability, tokensOf } from "./library-matches.mjs"

const index = buildIndex([
  {
    slug: "a",
    name: "Episode A",
    lines: ["It's just an artifact of the process.", "He took it off.", "Take off your shoes, please, right now."],
  },
  { slug: "b", name: "Episode B", lines: ["Artifacts of history.", "The plane will take off soon."] },
  { slug: "c", name: "Episode C", lines: ["We took off early, and it was great fun for everyone there."] },
])

describe("tokensOf", () => {
  it("lowercases, unifies apostrophes and strips edge punctuation", () => {
    assert.deepEqual(tokensOf("“Don’t” — stop, OK?"), ["don't", "stop", "ok"])
  })
})

describe("findMatches", () => {
  it("matches whole token runs, never inside a word", () => {
    const { total } = findMatches(index, ["artifact of"], { slug: "x", text: "" })
    assert.equal(total, 1)
  })

  it("excludes the sentence itself", () => {
    const { total } = findMatches(index, ["artifact of"], { slug: "a", text: "It's just an artifact of the process." })
    assert.equal(total, 0)
  })

  it("prefers one line per episode, shortest first, then fills to the limit", () => {
    const { total, picked } = findMatches(index, ["take off", "took off", "taking off"], { slug: "x", text: "" }, 3)
    assert.equal(total, 3)
    assert.deepEqual(
      picked.map(line => line.slug),
      ["b", "a", "c"],
    )
  })

  it("stops at the limit", () => {
    const { picked } = findMatches(index, ["take off", "took off"], { slug: "x", text: "" }, 1)
    assert.equal(picked.length, 1)
  })
})

describe("matchability", () => {
  it("always matches a multiword expression", () => {
    assert.equal(matchability(["take off"], index.wordCounts).matchable, true)
  })

  it("matches a single word only while it is rare in the library", () => {
    const counts = new Map([
      ["like", RARE_WORD_MAX + 1],
      ["artifact", 2],
    ])
    assert.equal(matchability(["like", "likes"], counts).matchable, false)
    assert.equal(matchability(["artifact", "artifacts"], counts).matchable, true)
  })
})
