/**
 * What this file locks down, and what it deliberately does not.
 *
 * The weight is on the pure functions. `unitKey` in particular has to keep matching the Postgres
 * unique index character for character:
 *
 *   UNIQUE (user_id, kind, slug, sentence_text, COALESCE(selected_text, ''))
 *
 * Get that wrong and the database writes duplicate rows — nothing anywhere would notice.
 *
 * The cache of that table is the `units` query, tested in `units-sync.test.ts`.
 *
 * Everything about how a selection is derived from a DOM Range is untested here on purpose: it needs
 * a real browser.
 */
import { describe, expect, it } from "vitest"

import { type Unit, type UnitDraft, buildUnit, draftKey, isUnit, unitKey, uuidFromBytes } from "./units-store"

const SLUG = "on-point-on-brand"
const SENTENCE = "So I think honest communication always lands."
const NOW = "2026-07-30T10:00:00.000Z"

const draft = (over: Partial<UnitDraft> = {}): UnitDraft => ({
  slug: SLUG,
  sentenceText: SENTENCE,
  sentenceZh: "所以我觉得，坦诚沟通总是有用的。",
  selectedText: "honest communication",
  ...over,
})

const stored = (over: Partial<Unit> = {}): Unit => ({ ...buildUnit(draft(), "server-1", NOW), ...over })

describe("unitKey", () => {
  it("treats a null selection and an empty one as the same key", () => {
    // This is COALESCE(selected_text, '') in the Postgres index. Without it a whole-sentence unit
    // (selected_text IS NULL) can never be deduped, because NULL is not equal to NULL in an index.
    const asNull = unitKey({ kind: "sentence", slug: SLUG, sentenceText: SENTENCE, selectedText: null })
    const asEmpty = unitKey({ kind: "sentence", slug: SLUG, sentenceText: SENTENCE, selectedText: "" })

    expect(asNull).toBe(asEmpty)
  })

  it("separates on every field", () => {
    const base = { kind: "selection" as const, slug: SLUG, sentenceText: SENTENCE, selectedText: "honest" }
    const keys = new Set([
      unitKey(base),
      unitKey({ ...base, kind: "sentence" }),
      unitKey({ ...base, slug: "why-having-hobbies" }),
      unitKey({ ...base, sentenceText: "A different sentence." }),
      unitKey({ ...base, selectedText: "communication" }),
    ])

    expect(keys.size).toBe(5)
  })

  it("cannot be forged into a collision by spaces inside the text", () => {
    /*
     * The reason the separator is NUL rather than a space. Sentences are full of spaces, so with a
     * space-joined key these two distinct units produce the same string:
     *   host "hello world" + selection "x"   vs   host "hello" + selection "world x"
     */
    const a = unitKey({ kind: "selection", slug: SLUG, sentenceText: "hello world", selectedText: "x" })
    const b = unitKey({ kind: "selection", slug: SLUG, sentenceText: "hello", selectedText: "world x" })

    expect(a).not.toBe(b)
  })
})

describe("buildUnit", () => {
  it("normalises the selection and keeps the anchor verbatim", () => {
    const unit = buildUnit(draft({ selectedText: " honest \n communication " }), "id-1", NOW)

    expect(unit.selectedText).toBe("honest communication")
    expect(unit.sentenceText).toBe(SENTENCE)
    expect(unit.kind).toBe("selection")
  })

  it("stores a whole-sentence selection as kind sentence with a null selectedText", () => {
    const unit = buildUnit(draft({ selectedText: SENTENCE }), "id-1", NOW)

    expect(unit.kind).toBe("sentence")
    expect(unit.selectedText).toBeNull()
  })

  it("stamps both timestamps from the clock it is handed", () => {
    const unit = buildUnit(draft(), "id-1", NOW)

    expect(unit.createdAt).toBe(NOW)
    expect(unit.updatedAt).toBe(NOW)
  })

  it("generates an id when none is given", () => {
    expect(buildUnit(draft()).id).not.toBe(buildUnit(draft()).id)
  })
})

describe("draftKey", () => {
  it("agrees with what buildUnit produces, for a partial selection", () => {
    // The whole point of the function: one derivation, so the control's "already saved?" lookup and
    // the stored row can never disagree about what "already saved" means.
    expect(draftKey(draft())).toBe(unitKey(buildUnit(draft(), "id-1", NOW)))
  })

  it("agrees with what buildUnit produces, for a whole-sentence selection", () => {
    // The case that needs COALESCE: buildUnit stores selectedText as null here, so a key built from
    // the raw draft has to collapse to the same string.
    const whole = draft({ selectedText: SENTENCE })

    expect(draftKey(whole)).toBe(unitKey(buildUnit(whole, "id-1", NOW)))
  })

  it("normalizes before keying, so a sloppy selection finds the tidy one", () => {
    expect(draftKey(draft({ selectedText: " honest \n communication " }))).toBe(draftKey(draft()))
  })
})

describe("isUnit", () => {
  it("accepts a row the server would return", () => {
    expect(isUnit(stored())).toBe(true)
  })

  it.each([
    ["null", null],
    ["a string", "unit"],
    ["a missing id", { ...stored(), id: undefined }],
    ["an unknown kind", { ...stored(), kind: "phrase" }],
    ["a missing sentence", { ...stored(), sentenceText: undefined }],
    ["a numeric selection", { ...stored(), selectedText: 7 }],
    // The collection page sorts on createdAt.localeCompare, which throws rather than degrades.
    ["a missing createdAt", { ...stored(), createdAt: undefined }],
    ["a numeric createdAt", { ...stored(), createdAt: 1_700_000_000_000 }],
    ["a missing updatedAt", { ...stored(), updatedAt: undefined }],
  ])("rejects %s", (_label, value) => {
    expect(isUnit(value)).toBe(false)
  })

  it("accepts a null selection, which is what a whole-sentence unit carries", () => {
    expect(isUnit({ ...stored(), kind: "sentence", selectedText: null })).toBe(true)
  })
})

describe("uuidFromBytes", () => {
  it("formats sixteen random bytes as a version 4 UUID, keeping the other 122 bits", () => {
    const id = uuidFromBytes(new Uint8Array(16).fill(0xff))
    expect(id).toBe("ffffffff-ffff-4fff-bfff-ffffffffffff")
    expect(uuidFromBytes(new Uint8Array(16))).toBe("00000000-0000-4000-8000-000000000000")
  })

  it("leaves the bytes it was given alone", () => {
    const bytes = new Uint8Array(16).fill(0xff)
    uuidFromBytes(bytes)
    expect(bytes[6]).toBe(0xff)
  })
})
