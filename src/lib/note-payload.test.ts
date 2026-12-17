import { describe, expect, it } from "vitest"

import { MAX_NOTE_BODY, parseNoteBodyPayload, parseNotePayload } from "./note-payload"

const valid = {
  id: "n1",
  slug: "ep-a",
  firstOccurrence: 0,
  lines: [
    { text: "First line.", zh: "第一句。" },
    { text: "Second line.", zh: null },
  ],
  body: "Evals outlast prompt tricks.",
}

describe("parseNotePayload", () => {
  it("accepts a note of one line or many", () => {
    expect(parseNotePayload(valid)).toEqual({ ...valid, absorb: [] })
    expect(parseNotePayload({ ...valid, lines: [valid.lines[0]] })).not.toBeNull()
    expect(parseNotePayload({ ...valid, lines: Array(9).fill(valid.lines[0]) })).not.toBeNull()
    expect(parseNotePayload({ ...valid, lines: Array(80).fill(valid.lines[0]) })).not.toBeNull()
  })

  it("refuses no lines", () => {
    expect(parseNotePayload({ ...valid, lines: [] })).toBeNull()
  })

  it("takes the notes this one absorbs, without itself or repeats", () => {
    expect(parseNotePayload({ ...valid, absorb: ["n2", "n3", "n2", "n1"] })?.absorb).toEqual(["n2", "n3"])
  })

  it("refuses an absorb list that is not a list of ids", () => {
    for (const absorb of ["n2", [""], [3], [null], ["x".repeat(500)]])
      expect(parseNotePayload({ ...valid, absorb })).toBeNull()
  })

  it("accepts an empty note body and refuses one past the limit", () => {
    expect(parseNotePayload({ ...valid, body: "" })?.body).toBe("")
    expect(parseNotePayload({ ...valid, body: "x".repeat(MAX_NOTE_BODY) })).not.toBeNull()
    expect(parseNotePayload({ ...valid, body: "x".repeat(MAX_NOTE_BODY + 1) })).toBeNull()
  })

  it("refuses a line without text, or with a translation that is not text", () => {
    expect(parseNotePayload({ ...valid, lines: [{ text: " ", zh: null }] })).toBeNull()
    expect(parseNotePayload({ ...valid, lines: [{ text: "A.", zh: 3 }] })).toBeNull()
  })

  it("reads a missing translation as none", () => {
    expect(parseNotePayload({ ...valid, lines: [{ text: "A." }] })?.lines).toEqual([{ text: "A.", zh: null }])
  })

  it("refuses an occurrence that is not a whole number from 0", () => {
    for (const firstOccurrence of [-1, 1.5, "0", null])
      expect(parseNotePayload({ ...valid, firstOccurrence })).toBeNull()
  })

  it("refuses anything that is not a note", () => {
    for (const body of [null, "note", 3, [], { ...valid, id: "" }, { ...valid, slug: undefined }]) {
      expect(parseNotePayload(body)).toBeNull()
    }
  })
})

describe("parseNoteBodyPayload", () => {
  it("takes the id and the body alone", () => {
    expect(parseNoteBodyPayload({ id: "n1", body: "Hi", lines: [] })).toEqual({ id: "n1", body: "Hi" })
  })

  it("refuses a body past the limit or a missing id", () => {
    expect(parseNoteBodyPayload({ id: "n1", body: "x".repeat(MAX_NOTE_BODY + 1) })).toBeNull()
    expect(parseNoteBodyPayload({ body: "Hi" })).toBeNull()
    expect(parseNoteBodyPayload({ id: "n1" })).toBeNull()
  })
})
