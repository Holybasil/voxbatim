import assert from "node:assert/strict"
import { describe, it } from "node:test"

import {
  alignTokens,
  captionTokens,
  diffAgainstSource,
  isStyleOmission,
  normalizedReading,
  sourceTokens,
} from "./transcript-diff.mjs"

const source = (...texts) => texts.map((text, i) => ({ start: i * 2, text }))

const filler = n =>
  Array.from({ length: n }, (_, i) => `sponsor${i}`)
    .join(" ")
    .trim()

describe("tokens", () => {
  it("records each caption word's line and character offsets", () => {
    const [first, second] = captionTokens(["Hello, world.", "Again"])
    assert.deepEqual(first, { line: 0, start: 0, end: 6, norm: "hello" })
    assert.equal(second.end, 13)
  })

  it("drops fillers and single-word stutters on both sides", () => {
    assert.deepEqual(
      captionTokens(["so um so the the plan"]).map(t => t.norm),
      ["so", "the", "plan"],
    )
    assert.deepEqual(
      sourceTokens(source("uh the plan plan")).map(t => t.norm),
      ["the", "plan"],
    )
  })

  it("reads text the way the alignment compares it", () => {
    assert.equal(normalizedReading("Drive-through, um, orders"), normalizedReading("drive through orders"))
  })
})

describe("diffAgainstSource", () => {
  it("finds nothing when the two agree", () => {
    const lines = ["And it's sort of where I found the rhythm.", "Then I moved on."]
    const result = diffAgainstSource(lines, source("and it's sort of where I found the rhythm then I moved on"))
    assert.deepEqual(result.substitutions, [])
    assert.deepEqual(result.covered, [true, true])
  })

  it("reports a substitution on the line it belongs to, with the caption's own span", () => {
    const lines = ["Hi there.", "And it's sort of where I found to rhythm.", "Then I moved on."]
    const { substitutions } = diffAgainstSource(
      lines,
      source("hi there and it's sort of where I found the rhythm then I moved on"),
    )
    assert.equal(substitutions.length, 1)
    assert.equal(substitutions[0].line, 1)
    assert.equal(substitutions[0].span, "to")
    assert.equal(substitutions[0].heard, "the")
    assert.equal(lines[1].slice(substitutions[0].start, substitutions[0].end), "to")
  })

  it("treats a hyphenated word and its two halves as the same", () => {
    const lines = ["Where they think about different shelves, drive-through orders, and stuff like that."]
    const result = diffAgainstSource(
      lines,
      source("where they think about different shelves drive through orders and stuff like that"),
    )
    assert.deepEqual(result.substitutions, [])
  })

  it("lists words only the other side has apart from the substitutions", () => {
    const lines = ["We went to the store", "and bought some bread today."]
    const result = diffAgainstSource(lines, source("we went to the store and then bought some bread today"))
    assert.deepEqual(result.substitutions, [])
    assert.deepEqual(result.insertions, [{ after: 1, before: 1, heard: "then", time: 0 }])
  })

  it("does not list a filler only the other side has", () => {
    const result = diffAgainstSource(["It was great."], source("so it was great"))
    assert.deepEqual(result.insertions, [])
  })

  it("reports a word the other side does not have, as a reading of nothing", () => {
    const lines = ["I think my instinct is told towards slow roasting."]
    const { substitutions } = diffAgainstSource(lines, source("I think my instinct is towards slow roasting"))
    assert.deepEqual(
      substitutions.map(s => [s.span, s.heard]),
      [["told", ""]],
    )
  })

  it("does not report what a clean-verbatim transcript leaves out", () => {
    const lines = [
      "And so like, you know, it was lovely.",
      "It was, it was the highlight.",
      "You know, you have your routine.",
    ]
    const result = diffAgainstSource(lines, source("it was lovely", "it was the highlight", "you have your routine"))
    assert.deepEqual(result.substitutions, [])
    assert.equal(result.stats.omitted, 3)
  })

  it("re-syncs after a long stretch only the other side has", () => {
    const lines = ["We talked about hiring the very best people.", "And then the I see panel came up."]
    const result = diffAgainstSource(
      lines,
      source("we talked about hiring the very best people", filler(400), "and then the IC panel came up"),
    )
    assert.deepEqual(
      result.substitutions.map(s => [s.line, s.span, s.heard]),
      [[1, "I see", "IC"]],
    )
    assert.deepEqual(result.covered, [true, true])
  })

  it("does not re-sync on a common phrase inside a long stretch only the other side has", () => {
    const lines = [
      "We talked about hiring the very best people.",
      "Then we moved on to the question of how a small team keeps its focus over many years.",
      "Most people never manage it at all, honestly.",
      "And that is a real risk for any young company.",
    ]
    const result = diffAgainstSource(
      lines,
      source(
        "we talked about hiring the very best people",
        filler(150),
        "and that is why having the right insurance matters",
        filler(250),
        "then we moved on to the question of how a small team keeps its focus over many years",
        "most people never manage it at all honestly",
        "and that is a real risk for any young company",
      ),
    )
    assert.deepEqual(result.covered, [true, true, true, true])
    assert.equal(result.insertions.length, 1)
    assert.equal(result.insertions[0].after, 0)
    assert.equal(result.insertions[0].before, 1)
  })

  it("does not jump far ahead on a short match when the captions repeat a misheard line", () => {
    const loop = "And I think we've got a new oven coming in."
    const lines = [
      "We talked about hiring the very best people.",
      "We've got a new oven coming in.",
      loop,
      loop,
      loop,
      loop,
      "often in a lot of ways, cooks can work well together if they find a shared rhythm.",
      "Then we planned the whole next season around it.",
    ]
    const result = diffAgainstSource(
      lines,
      source(
        "we talked about hiring the very best people",
        "these five recipes are really important to showcase this oven",
        "we think this oven will win them like V8 is like it is peak time",
        "yes you know what I mean and so it's like trying to build a shared habit around that which is",
        "often in a lot of ways cooks can work well together if they find a shared rhythm",
        "then we planned the whole next season around it",
        filler(300),
        "and we've got a few dishes thankfully that have sold and are growing",
        filler(50),
      ),
    )
    assert.deepEqual(result.covered, [true, false, false, false, false, false, true, true])
    assert.equal(result.mismatches.length, 1)
    assert.deepEqual(
      { ...result.mismatches[0], heard: result.mismatches[0].heard.split(" ").slice(0, 3).join(" ") },
      { firstLine: 1, lastLine: 5, oursWords: 47, sourceWords: 36, heard: "these five recipes", time: 2 },
    )
    assert.ok(
      result.insertions.every(i => i.heard.split(" ").length < 100),
      result.insertions.map(i => i.heard.split(" ").length).join(", "),
    )
  })

  it("skips a disagreement that crosses a line boundary", () => {
    const lines = ["It was about the prices", "comms one oh one, really."]
    const result = diffAgainstSource(lines, source("it was about the crisis talks one oh one really"))
    assert.deepEqual(result.substitutions, [])
    assert.equal(result.stats.skipped, 1)
    assert.deepEqual(result.mismatches, [])
  })

  it("marks a line uncovered when the other side never reached it", () => {
    const lines = ["Shared opening words here.", "Completely different ending nobody else said."]
    const result = diffAgainstSource(lines, source("shared opening words here"))
    assert.deepEqual(result.covered, [true, false])
  })
})

describe("isStyleOmission", () => {
  it("is true for fillers and style phrases alone", () => {
    assert.ok(isStyleOmission(["and", "so", "like", "you", "know"]))
    assert.ok(isStyleOmission(["kind", "of"]))
  })

  it("is true for one copy of a repeat on either side", () => {
    assert.ok(isStyleOmission(["it", "was"], ["it", "was"], ["the", "highlight"]))
    assert.ok(isStyleOmission(["we", "went"], ["so"], ["we", "went", "home"]))
  })

  it("finds a repeat wherever the alignment happened to cut it", () => {
    assert.ok(isStyleOmission(["know", "you"], ["you"], ["have", "your"]))
  })

  it("is false for a content word", () => {
    assert.ok(!isStyleOmission(["told"], ["instinct", "is"], ["towards", "slow"]))
    assert.ok(!isStyleOmission(["free"], ["its", "not"], []))
  })
})

describe("alignTokens", () => {
  it("returns the skipped stretch of both sides as one hunk", () => {
    const a = captionTokens(["one two three four five six seven"])
    const b = sourceTokens(source("one two THREE-ISH four five six seven"))
    const { hunks } = alignTokens(a, b)
    assert.equal(hunks.length, 1)
    assert.deepEqual(
      hunks[0].ours.map(t => t.norm),
      ["three"],
    )
    assert.deepEqual(
      hunks[0].theirs.map(t => t.norm),
      ["threeish"],
    )
  })
})
