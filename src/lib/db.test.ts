/**
 * `toUnit` is the seam between the table and the client, and it is the third place the column names
 * appear — after `scripts/lib/schema.mjs` and the SQL in `src/app/api/units/route.ts`. A name wrong
 * here does not throw: the field arrives `undefined`, `String(undefined)` makes it the text
 * "undefined", and a collection full of the word "undefined" is the first anyone hears about it.
 *
 * `db()` itself is not tested. It parses a URL and returns a function; there is nothing to assert
 * that would not just restate the driver.
 */
import { describe, expect, it } from "vitest"

import { COMPLETION_COLUMNS, NOTE_COLUMNS, UNIT_COLUMNS, toCompletion, toNote, toUnit } from "./db"

const row = (overrides: Record<string, unknown> = {}) => ({
  id: "unit-1",
  kind: "selection",
  slug: "why-having-hobbies",
  selected_text: "honest communication",
  sentence_text: "It comes down to honest communication.",
  sentence_zh: "归根结底是坦诚的沟通。",
  created_at: new Date("2026-07-29T10:00:00.000Z"),
  updated_at: new Date("2026-07-29T10:00:00.000Z"),
  ...overrides,
})

describe("toUnit", () => {
  it("maps every column the client needs", () => {
    expect(toUnit(row())).toEqual({
      id: "unit-1",
      kind: "selection",
      slug: "why-having-hobbies",
      selectedText: "honest communication",
      sentenceText: "It comes down to honest communication.",
      sentenceZh: "归根结底是坦诚的沟通。",
      enrich: null,
      senseNo: 1,
      sensePending: false,
      contentSource: "",
      contentUpdatedAt: "2026-07-29T10:00:00.000Z",
      createdAt: "2026-07-29T10:00:00.000Z",
      updatedAt: "2026-07-29T10:00:00.000Z",
    })
  })

  it("maps where the card's content comes from and when it last changed", () => {
    expect(
      toUnit(row({ content_source: "reply-1", content_updated_at: new Date("2026-11-19T10:00:00.000Z") })),
    ).toMatchObject({ contentSource: "reply-1", contentUpdatedAt: "2026-11-19T10:00:00.000Z" })
  })

  it("maps the enrich columns when the row has a lemma", () => {
    const unit = toUnit(
      row({
        lemma_key: "honest communication",
        lemma_display: "honest communication",
        pos: "phrase",
        lexical_type: "collocation",
        sense_zh: "坦诚沟通",
        search_patterns: ["honest communication", 3],
      }),
    )
    expect(unit.enrich).toEqual({
      lemmaKey: "honest communication",
      lemmaDisplay: "honest communication",
      pos: "phrase",
      lexicalType: "collocation",
      senseZh: "坦诚沟通",
      searchPatterns: ["honest communication"],
    })
  })

  // NULL is the whole-sentence case and NULL is what an untranslated episode leaves behind. Both
  // have to survive as null rather than becoming the string "null".
  it("reads the sense columns, and treats a row from before they existed as the first, settled sense", () => {
    expect(toUnit(row({ sense_no: 2, sense_pending: true }))).toMatchObject({ senseNo: 2, sensePending: true })
    expect(toUnit(row())).toMatchObject({ senseNo: 1, sensePending: false })
  })

  it("keeps NULLs as null", () => {
    const unit = toUnit(row({ selected_text: null, sentence_zh: null, kind: "sentence" }))
    expect(unit.selectedText).toBeNull()
    expect(unit.sentenceZh).toBeNull()
  })

  it("normalises timestamps whether they arrive as Date or as text", () => {
    const asText = toUnit(row({ created_at: "2026-07-29T10:00:00.000Z" }))
    expect(asText.createdAt).toBe("2026-07-29T10:00:00.000Z")
  })

  // One unreadable timestamp must not take the whole collection down with it, and it must not
  // silently become the string "Invalid Date" either.
  it("survives an unreadable timestamp without throwing", () => {
    expect(() => toUnit(row({ created_at: "not a date" }))).not.toThrow()
    expect(toUnit(row({ created_at: "not a date" })).createdAt).toBe("1970-01-01T00:00:00.000Z")
  })
})

describe("UNIT_COLUMNS", () => {
  /*
   * The column list is interpolated into SQL, so it is checked here rather than trusted: it must
   * name exactly the columns toUnit reads, and must not carry deleted_at or user_id,
   * which the client has no use for and which would only widen every response.
   */
  it("selects exactly what toUnit reads", () => {
    const selected = UNIT_COLUMNS.split(",").map(column => column.trim())
    expect(selected).toEqual([
      "id",
      "kind",
      "slug",
      "selected_text",
      "sentence_text",
      "sentence_zh",
      "lemma_key",
      "lemma_display",
      "pos",
      "lexical_type",
      "sense_zh",
      "search_patterns",
      "sense_no",
      "sense_pending",
      "content_source",
      "content_updated_at",
      "created_at",
      "updated_at",
    ])
  })
})

describe("toCompletion", () => {
  it("builds the client's row from the table's", () => {
    expect(toCompletion({ slug: "an-episode", finished_at: new Date("2026-09-09T12:00:00.000Z") })).toEqual({
      slug: "an-episode",
      finishedAt: "2026-09-09T12:00:00.000Z",
    })
  })

  it("normalises a stringified timestamp to the same instant", () => {
    expect(toCompletion({ slug: "an-episode", finished_at: "2026-09-09T12:00:00.000Z" }).finishedAt).toBe(
      "2026-09-09T12:00:00.000Z",
    )
  })

  it("survives an unreadable timestamp without throwing", () => {
    expect(() => toCompletion({ slug: "an-episode", finished_at: "not a date" })).not.toThrow()
    expect(toCompletion({ slug: "an-episode", finished_at: "not a date" }).finishedAt).toBe("1970-01-01T00:00:00.000Z")
  })
})

describe("COMPLETION_COLUMNS", () => {
  it("selects exactly what toCompletion reads", () => {
    expect(COMPLETION_COLUMNS.split(",").map(column => column.trim())).toEqual(["slug", "finished_at"])
  })

  it("never sends user_id to a client", () => {
    expect(COMPLETION_COLUMNS).not.toContain("user_id")
  })
})

describe("toNote", () => {
  const noteRow = {
    id: "n1",
    slug: "an-episode",
    first_occurrence: 1,
    lines: [
      { text: "First.", zh: "第一。" },
      { text: "Second.", zh: null },
    ],
    body: "Why it matters.",
    created_at: new Date("2026-11-25T10:00:00.000Z"),
    updated_at: "2026-11-25T11:00:00.000Z",
  }

  it("builds the client's note from the table's row", () => {
    expect(toNote(noteRow)).toEqual({
      id: "n1",
      slug: "an-episode",
      firstOccurrence: 1,
      lines: [
        { text: "First.", zh: "第一。" },
        { text: "Second.", zh: null },
      ],
      body: "Why it matters.",
      createdAt: "2026-11-25T10:00:00.000Z",
      updatedAt: "2026-11-25T11:00:00.000Z",
    })
  })

  it("drops a malformed line rather than sending it", () => {
    expect(toNote({ ...noteRow, lines: [{ text: "Kept." }, { zh: "无" }, "x"] }).lines).toEqual([
      { text: "Kept.", zh: null },
    ])
  })
})

describe("NOTE_COLUMNS", () => {
  it("selects exactly what toNote reads, and never user_id or the tombstone", () => {
    expect(NOTE_COLUMNS.split(",").map(column => column.trim())).toEqual([
      "id",
      "slug",
      "first_occurrence",
      "lines",
      "body",
      "created_at",
      "updated_at",
    ])
  })
})
