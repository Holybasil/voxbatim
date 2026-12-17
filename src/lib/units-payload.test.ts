/**
 * The only automated coverage `/api/units` has.
 *
 * Because the routes read cookies through `next/headers`, none of them can be driven from vitest —
 * their auth, their SQL and their error handling are verified by hand with `curl`. Parsing is the
 * one part that is a pure function of the request body, so every case that matters about what the
 * project's sole write path will accept has to be pinned here or nowhere.
 *
 * The cases with teeth are the ones where a bad row is *storable*: it inserts, it returns 200, and
 * it is wrong later. A `kind` that disagrees with `selectedText` is the sharpest of those — the row
 * exists, and `unitKey` computes a key it was never stored under, so the client can never find it
 * again and "already saved?" answers no forever.
 */
import { describe, expect, it } from "vitest"

import {
  MAX_KEY_TEXT_BYTES,
  MAX_SELECTION_LENGTH,
  MAX_SENTENCE_LENGTH,
  MAX_UNITS_PER_REQUEST,
  parseIdPayload,
  parseSourcePayload,
  parseUnitsPayload,
} from "./units-payload"

const SENTENCE = "It comes down to honest communication."

const unit = (overrides: Record<string, unknown> = {}) => ({
  id: "unit-1",
  kind: "selection",
  slug: "why-having-hobbies",
  selectedText: "honest communication",
  sentenceText: SENTENCE,
  sentenceZh: "归根结底是坦诚的沟通。",
  createdAt: "2026-07-29T10:00:00.000Z",
  ...overrides,
})

const parse = (...units: unknown[]) => parseUnitsPayload({ units })

describe("parseUnitsPayload", () => {
  it("accepts a well-formed selection", () => {
    expect(parse(unit())).toEqual([
      {
        id: "unit-1",
        kind: "selection",
        slug: "why-having-hobbies",
        selectedText: "honest communication",
        sentenceText: SENTENCE,
        sentenceZh: "归根结底是坦诚的沟通。",
        enrich: null,
        contentSource: "",
        createdAt: "2026-07-29T10:00:00.000Z",
      },
    ])
  })

  it("keeps which answer the card was saved from, and rejects one that is not a string", () => {
    expect(parse(unit({ contentSource: "reply-1" }))?.[0].contentSource).toBe("reply-1")
    expect(parse(unit({ contentSource: 7 }))).toBeNull()
  })

  it("keys the lemma itself and ignores any key the client sent", () => {
    const enrich = {
      lemmaKey: "anything",
      lemmaDisplay: "Honest communication",
      pos: "phrase",
      lexicalType: "collocation",
      senseZh: "坦诚沟通",
      searchPatterns: ["honest communication"],
    }
    expect(parse(unit({ enrich }))?.[0].enrich).toEqual({ ...enrich, lemmaKey: "honest communication" })
  })

  it("refuses enrich on a whole-sentence unit, and a damaged enrich", () => {
    const enrich = { lemmaDisplay: "x", pos: "noun", lexicalType: "word", senseZh: "x", searchPatterns: [] }
    expect(parse(unit({ kind: "sentence", selectedText: null, enrich }))).toBeNull()
    expect(parse(unit({ enrich: { ...enrich, searchPatterns: [1] } }))).toBeNull()
    expect(parse(unit({ enrich: { ...enrich, lemmaDisplay: "sth" } }))).toBeNull()
    expect(parse(unit({ enrich: "x" }))).toBeNull()
  })

  it("accepts a whole-sentence unit, which carries no selection", () => {
    expect(parse(unit({ kind: "sentence", selectedText: null }))?.[0].selectedText).toBeNull()
  })

  it("normalises the selection the same way the client did at capture", () => {
    const nbsp = String.fromCharCode(0xa0)
    expect(parse(unit({ selectedText: `  honest${nbsp}\n communication ` }))?.[0].selectedText).toBe(
      "honest communication",
    )
  })

  it("keeps an untranslated episode's null rather than inventing text", () => {
    expect(parse(unit({ sentenceZh: null }))?.[0].sentenceZh).toBeNull()
  })

  it("treats a missing createdAt as null, for the server to stamp", () => {
    expect(parse(unit({ createdAt: undefined }))?.[0].createdAt).toBeNull()
  })

  /*
   * The storable-but-wrong cases. Each of these inserts happily and is only noticed much later.
   */
  it("rejects a sentence unit that carries a selection", () => {
    expect(parse(unit({ kind: "sentence", selectedText: "honest" }))).toBeNull()
  })

  it("rejects a selection unit with no selection", () => {
    expect(parse(unit({ kind: "selection", selectedText: null }))).toBeNull()
  })

  // Rejected by the client too: this is what a selection spanning two rows, or landing in the
  // Chinese translation under the sentence, looks like by the time it reaches here.
  it("rejects a selection that is not inside its host sentence", () => {
    expect(parse(unit({ selectedText: "words from another line" }))).toBeNull()
    expect(parse(unit({ selectedText: "归根结底" }))).toBeNull()
  })

  // A selection covering the whole sentence is a sentence unit. Accepting it as a selection would
  // store the same expression under two different keys.
  it("rejects a selection that covers its whole sentence", () => {
    expect(parse(unit({ kind: "selection", selectedText: SENTENCE }))).toBeNull()
  })

  it("rejects a selection that is only whitespace", () => {
    expect(parse(unit({ selectedText: "   " }))).toBeNull()
  })

  it.each([
    ["a missing id", { id: undefined }],
    ["an empty id", { id: "  " }],
    ["a non-string id", { id: 7 }],
    ["an unknown kind", { kind: "phrase" }],
    ["a missing kind", { kind: undefined }],
    ["a missing slug", { slug: undefined }],
    ["a missing sentence", { sentenceText: undefined }],
    ["an empty sentence", { sentenceText: "" }],
    ["a non-string sentence", { sentenceText: 7 }],
    ["a non-string translation", { sentenceZh: 7 }],
    ["an unparseable createdAt", { createdAt: "the day before yesterday" }],
    ["a non-string createdAt", { createdAt: 1_800_000_000_000 }],
  ])("rejects %s", (_label, overrides) => {
    expect(parse(unit(overrides))).toBeNull()
  })

  it.each([
    ["a sentence past the cap", { sentenceText: "x".repeat(MAX_SENTENCE_LENGTH + 1) }],
    ["a selection past the cap", { selectedText: "x".repeat(MAX_SELECTION_LENGTH + 1) }],
    ["a sentence too long to index", { sentenceText: "x".repeat(MAX_KEY_TEXT_BYTES + 1) }],
    [
      "a sentence whose UTF-8 is too long to index",
      { sentenceText: "句".repeat(Math.ceil(MAX_KEY_TEXT_BYTES / 3) + 1) },
    ],
  ])("rejects %s", (_label, overrides) => {
    expect(parse(unit(overrides))).toBeNull()
  })

  it("keeps every caption line, the longest of which is about 600 bytes", () => {
    expect(
      parse(unit({ kind: "sentence", selectedText: null, sentenceText: "x".repeat(MAX_KEY_TEXT_BYTES) })),
    ).not.toBeNull()
  })

  /*
   * All or nothing. A partial write during the first-pull merge would leave a device believing it
   * had synced, with nothing anywhere recording what was dropped.
   */
  it("rejects the whole batch when one unit is bad", () => {
    expect(parse(unit(), unit({ id: "unit-2", kind: "phrase" }), unit({ id: "unit-3" }))).toBeNull()
  })

  it("accepts a batch up to the cap and refuses one past it", () => {
    const batch = (size: number) => Array.from({ length: size }, (_, index) => unit({ id: `unit-${index}` }))
    expect(parseUnitsPayload({ units: batch(MAX_UNITS_PER_REQUEST) })).toHaveLength(MAX_UNITS_PER_REQUEST)
    expect(parseUnitsPayload({ units: batch(MAX_UNITS_PER_REQUEST + 1) })).toBeNull()
  })

  it.each([
    ["null", null],
    ["a string", "units"],
    ["an array at the top level", [{}]],
    ["an object with no units", {}],
    ["units that is not an array", { units: "one" }],
    ["an empty batch", { units: [] }],
    ["a batch of non-objects", { units: ["unit-1"] }],
    ["a batch containing null", { units: [null] }],
  ])("rejects a body that is %s", (_label, body) => {
    expect(parseUnitsPayload(body)).toBeNull()
  })
})

describe("parseIdPayload", () => {
  it("accepts an id", () => {
    expect(parseIdPayload({ id: "unit-1" })).toBe("unit-1")
  })

  it.each([
    ["null", null],
    ["a string body", "unit-1"],
    ["no id", {}],
    ["an empty id", { id: "  " }],
    ["a non-string id", { id: 7 }],
  ])("rejects %s", (_label, body) => {
    expect(parseIdPayload(body)).toBeNull()
  })
})

describe("parseSourcePayload", () => {
  it("accepts a unit id with a reply id, or with the empty string that names the analysis", () => {
    expect(parseSourcePayload({ id: "unit-1", source: "reply-1" })).toEqual({ id: "unit-1", source: "reply-1" })
    expect(parseSourcePayload({ id: "unit-1", source: "" })).toEqual({ id: "unit-1", source: "" })
  })

  it.each([
    ["null", null],
    ["no source", { id: "unit-1" }],
    ["a null source", { id: "unit-1", source: null }],
    ["a non-string source", { id: "unit-1", source: 3 }],
    ["no id", { source: "reply-1" }],
  ])("rejects %s", (_label, body) => {
    expect(parseSourcePayload(body)).toBeNull()
  })
})
