import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { describe, it } from "node:test"

import {
  decideLine,
  isCosmetic,
  questionGroup,
  replaceSpans,
  retextCommand,
  shellQuote,
  supportFor,
  verdictFor,
} from "./caption-verdict.ts"

const finding = (text, span, replacement, extra = {}) => {
  const start = text.indexOf(span)
  return { span, start, end: start + span.length, replacement, kind: "misheard", confidence: "high", ...extra }
}

const heard = (text, span, reading) => {
  const start = text.indexOf(span)
  return { line: 0, span, start, end: start + span.length, heard: reading }
}

const youtube = (substitutions: ReturnType<typeof heard>[] = [], covered = true) => ({
  name: "youtube",
  substitutions,
  covered,
})
const apple = (substitutions: ReturnType<typeof heard>[] = [], covered = true) => ({
  name: "apple",
  substitutions,
  covered,
})

const TRADE = "And it's kind of where I learned to trade."
const MABEL = "And ultimately, we're not just Mabel gazing."
const LONG_WAY = "And I think transparency, whether it's internal communications or external, goes a really long way."
const POLLY = "this is going to sound a little polyamic, but"

describe("supportFor", () => {
  it("agrees when YouTube heard the word Claude proposes", () => {
    assert.equal(supportFor(TRADE, finding(TRADE, "to trade", "the trade"), [heard(TRADE, "to", "the")], true), "agree")
  })

  it("agrees across hyphenation and case", () => {
    const f = finding(MABEL, "Mabel gazing", "navel gazing")
    assert.equal(supportFor(MABEL, f, [heard(MABEL, "Mabel gazing.", "navel-gazing.")], true), "agree")
  })

  it("agrees when YouTube's reading also carries a neighbouring word", () => {
    const text = "or the rise of the power I see."
    assert.equal(
      supportFor(text, finding(text, "power I see", "power IC"), [heard(text, "I see.", "IC. Yeah.")], true),
      "agree",
    )
  })

  it("agrees when YouTube splits a compound the proposal joins", () => {
    const text = "different stages, pastor rates, and things"
    const f = finding(text, "pastor rates", "pass-through rates")
    assert.equal(supportFor(text, f, [heard(text, "pastor", "pass through")], true), "agree")
  })

  it("conflicts when YouTube heard a third thing", () => {
    const f = finding(POLLY, "polyamic", "Pollyannic")
    assert.equal(supportFor(POLLY, f, [heard(POLLY, "polyamic,", "polyannic,")], true), "conflict")
  })

  it("conflicts when YouTube still has the word being removed", () => {
    const text = "I'll work with companies"
    assert.equal(
      supportFor(text, finding(text, "I'll work", "I've worked"), [heard(text, "I'll work", "worked")], true),
      "conflict",
    )
  })

  it("does not match a short word inside a longer one", () => {
    const text = "you can do a scale"
    assert.equal(
      supportFor(text, finding(text, "do a scale", "do at scale"), [heard(text, "do a", "do that")], true),
      "conflict",
    )
  })

  it("is silent when YouTube covered the line and heard what whisper did", () => {
    assert.equal(supportFor(TRADE, finding(TRADE, "to trade", "the trade"), [], true), "silent")
  })

  it("is none when YouTube never covered the line", () => {
    assert.equal(supportFor(TRADE, finding(TRADE, "to trade", "the trade"), [], false), "none")
  })

  it("agrees when the other side does not have the word Claude removes", () => {
    const text = "my impulse is told towards side chat"
    const f = finding(text, "is told towards", "is towards")
    assert.equal(supportFor(text, f, [heard(text, "told", "")], true), "agree")
  })

  it("conflicts when the other side does not have a word Claude keeps", () => {
    const text = "my impulse is told towards side chat"
    const f = finding(text, "told", "tilted")
    assert.equal(supportFor(text, f, [heard(text, "told", "")], true), "conflict")
  })
})

describe("isCosmetic", () => {
  it("is true for case, hyphen and spacing alone", () => {
    assert.ok(isCosmetic({ span: "cursor", replacement: "Cursor" }))
    assert.ok(isCosmetic({ span: "Lenny's product pass.com", replacement: "lennysproductpass.com" }))
    assert.ok(!isCosmetic({ span: "Whisperflow", replacement: "Wispr Flow" }))
  })
})

describe("verdictFor", () => {
  const table: [string, string, boolean, string, string][] = [
    ["misheard", "high", false, "agree", "auto"],
    ["misheard", "medium", false, "agree", "auto"],
    ["misheard", "low", false, "agree", "drop"],
    ["misheard", "high", false, "conflict", "ask"],
    ["misheard", "medium", false, "conflict", "ask"],
    ["misheard", "low", false, "conflict", "drop"],
    ["misheard", "high", false, "silent", "ask"],
    ["misheard", "medium", false, "silent", "drop"],
    ["misheard", "high", false, "none", "ask"],
    ["misheard", "medium", false, "none", "drop"],
    ["spelling", "high", false, "agree", "auto"],
    ["spelling", "medium", false, "agree", "ask"],
    ["spelling", "high", false, "silent", "ask"],
    ["spelling", "low", false, "agree", "drop"],
    ["spelling", "medium", true, "silent", "ask"],
    ["spelling", "low", true, "silent", "drop"],
  ]
  for (const [kind, confidence, cosmetic, support, expected] of table)
    it(`one source: ${kind} · ${confidence} · ${cosmetic ? "cosmetic · " : ""}${support} → ${expected}`, () =>
      assert.equal(verdictFor({ kind, confidence, cosmetic }, [support]), expected))

  const twoSources: [string, string, string[], string][] = [
    ["misheard", "medium", ["agree", "agree"], "auto"],
    ["misheard", "medium", ["agree", "silent"], "auto"],
    ["misheard", "medium", ["agree", "none"], "auto"],
    ["misheard", "high", ["agree", "conflict"], "ask"],
    ["misheard", "high", ["silent", "silent"], "ask"],
    ["misheard", "medium", ["silent", "none"], "drop"],
    ["spelling", "high", ["agree", "silent"], "auto"],
    ["spelling", "high", ["agree", "conflict"], "ask"],
  ]
  for (const [kind, confidence, supports, expected] of twoSources)
    it(`two sources: ${kind} · ${confidence} · ${supports.join(" + ")} → ${expected}`, () =>
      assert.equal(verdictFor({ kind, confidence, cosmetic: false }, supports), expected))

  it("with no source at all, a high finding is asked and a medium one dropped", () => {
    assert.equal(verdictFor({ kind: "misheard", confidence: "high", cosmetic: false }, []), "ask")
    assert.equal(verdictFor({ kind: "misheard", confidence: "medium", cosmetic: false }, []), "drop")
  })
})

describe("decideLine", () => {
  it("applies a two-source correction automatically", () => {
    const decision = decideLine({
      text: TRADE,
      findings: [finding(TRADE, "to trade", "the trade")],
      sources: [youtube([heard(TRADE, "to", "the")])],
    })
    assert.equal(decision.verdict, "auto")
    assert.equal(decision.to, "And it's kind of where I learned the trade.")
    assert.equal(decision.group, null)
    assert.deepEqual(decision.items[0].sources, { youtube: { support: "agree", heard: ["the"] } })
  })

  it("applies a correction Apple backs on a line YouTube heard the way whisper did", () => {
    const decision = decideLine({
      text: TRADE,
      findings: [finding(TRADE, "to trade", "the trade", { confidence: "medium" })],
      sources: [youtube(), apple([heard(TRADE, "to", "the")])],
    })
    assert.equal(decision.verdict, "auto")
    assert.deepEqual(
      Object.entries(decision.items[0].sources).map(([name, s]) => [name, s.support]),
      [
        ["youtube", "silent"],
        ["apple", "agree"],
      ],
    )
  })

  it("removes a word whisper added when Apple does not have it", () => {
    const text = "my impulse is told towards side chat"
    const decision = decideLine({
      text,
      findings: [finding(text, "is told towards", "is towards")],
      sources: [apple([heard(text, "told", "")])],
    })
    assert.equal(decision.verdict, "auto")
    assert.equal(decision.to, "my impulse is towards side chat")
    assert.deepEqual(
      decision.alternatives.map(a => a.source),
      ["claude"],
    )
  })

  it("offers each disagreeing source's reading beside Claude's", () => {
    const decision = decideLine({
      text: POLLY,
      findings: [finding(POLLY, "polyamic", "Pollyannic")],
      sources: [youtube([heard(POLLY, "polyamic,", "polyannic,")]), apple([heard(POLLY, "polyamic,", "polygamic,")])],
    })
    assert.equal(decision.verdict, "ask")
    assert.deepEqual(
      decision.alternatives.map(a => a.source),
      ["claude", "youtube", "apple"],
    )
  })

  it("says the translation must be redone when a kept finding says it followed the misheard word", () => {
    const text = "So I have a lot of mentioned of things"
    const followed = decideLine({
      text,
      findings: [finding(text, "of mentioned of", "I mentioned, of", { zhFollows: true })],
      sources: [apple([heard(text, "of", "I")])],
    })
    assert.equal(followed.zhFollows, true)
    const dropped = decideLine({
      text,
      findings: [finding(text, "of mentioned of", "I mentioned, of", { zhFollows: true, confidence: "low" })],
      sources: [apple()],
    })
    assert.equal(dropped.zhFollows, false)
  })

  it("asks when only Claude objects to a line YouTube heard the same way", () => {
    const text = "You really saw how Zoom became such a critical part"
    const decision = decideLine({ text, findings: [finding(text, "You really", "He really")], sources: [youtube()] })
    assert.equal(decision.verdict, "ask")
    assert.deepEqual(
      decision.alternatives.map(a => a.source),
      ["claude"],
    )
  })

  it("leaves a correct line alone when YouTube does not back a medium objection", () => {
    const decision = decideLine({
      text: LONG_WAY,
      findings: [finding(LONG_WAY, "goes a really", "those are really", { confidence: "medium" })],
      sources: [youtube()],
    })
    assert.equal(decision.verdict, "drop")
    assert.equal(decision.to, null)
  })

  it("offers YouTube's reading beside Claude's when they conflict", () => {
    const decision = decideLine({
      text: POLLY,
      findings: [finding(POLLY, "polyamic", "Pollyannic")],
      sources: [youtube([heard(POLLY, "polyamic,", "polyannic,")])],
    })
    assert.equal(decision.verdict, "ask")
    assert.deepEqual(decision.alternatives, [
      { source: "claude", to: "this is going to sound a little Pollyannic, but" },
      { source: "youtube", to: "this is going to sound a little polyannic, but" },
    ])
  })

  it("asks for the whole line when one of its findings needs asking", () => {
    const text = "the poor narrative about the prices today"
    const decision = decideLine({
      text,
      findings: [finding(text, "poor", "core"), finding(text, "prices", "crisis")],
      sources: [youtube([heard(text, "poor", "core")])],
    })
    assert.equal(decision.verdict, "ask")
    assert.equal(decision.to, "the core narrative about the crisis today")
  })

  it("keeps the more confident of two overlapping findings", () => {
    const text = "about the prices comms"
    const decision = decideLine({
      text,
      findings: [
        finding(text, "prices comms", "crisis comms", { confidence: "medium" }),
        finding(text, "prices", "crisis", { confidence: "high" }),
      ],
      sources: [youtube([], false)],
    })
    assert.equal(decision.items.length, 1)
    assert.equal(decision.to, "about the crisis comms")
  })
})

describe("questionGroup", () => {
  const ask = (span, replacement, cosmetic = false) => ({ span, replacement, cosmetic, verdict: "ask" })

  it("puts every cosmetic-only line in one group", () => {
    assert.equal(questionGroup([ask("cursor", "Cursor", true)]), "cosmetic")
  })

  it("groups the same correction wherever it occurs, ignoring shared words and case", () => {
    assert.equal(questionGroup([ask("The Pit", "The Pitt")]), questionGroup([ask("the pit", "The Pitt")]))
    assert.equal(questionGroup([ask("generally", "genuinely")]), "generally→genuinely")
    assert.equal(questionGroup([ask("prices comms 101", "crisis comms 101")]), questionGroup([ask("prices", "crisis")]))
  })
})

describe("replaceSpans", () => {
  it("replaces several spans without shifting later offsets", () => {
    assert.equal(
      replaceSpans("a bb c", [
        { start: 0, end: 1, text: "xyz" },
        { start: 2, end: 4, text: "q" },
      ]),
      "xyz q c",
    )
  })
})

describe("retext commands", () => {
  const nasty = `priced $4.99 and "quoted" — it's fine`

  it("survives the shell unchanged", () => {
    const echoed = execFileSync("sh", ["-c", `printf %s ${shellQuote(nasty)}`], { encoding: "utf8" })
    assert.equal(echoed, nasty)
  })

  it("is a dry run unless asked to apply", () => {
    assert.doesNotMatch(retextCommand("slug", "a", "b"), /--apply/)
    assert.match(retextCommand("slug", "a", "b", { apply: true }), / --apply$/)
    assert.match(
      retextCommand("slug", "a", "b"),
      /^node --env-file=\.env\.local scripts\/retext\.ts slug --from 'a' --to 'b'$/,
    )
  })

  it("asks retext to drop the translation when told to", () => {
    assert.match(retextCommand("slug", "a", "b", { dropTranslation: true }), / --to 'b' --drop-translation$/)
    assert.match(
      retextCommand("slug", "a", "b", { dropTranslation: true, apply: true }),
      / --drop-translation --apply$/,
    )
  })
})
