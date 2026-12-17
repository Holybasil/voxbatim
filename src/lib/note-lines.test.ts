import { describe, expect, it } from "vitest"

import { type PlacedNote, lineOwners, mergedBody, notesIn, tapLine } from "./note-lines"

describe("lineOwners", () => {
  it("marks each line with the note it belongs to", () => {
    expect(lineOwners(5, [{ id: "a", range: { start: 1, end: 2 } }])).toEqual([null, "a", "a", null, null])
  })

  it("gives an overlapping line to the earlier note", () => {
    const placed = [
      { id: "old", range: { start: 0, end: 2 } },
      { id: "new", range: { start: 2, end: 3 } },
    ]
    expect(lineOwners(4, placed)).toEqual(["old", "old", "old", "new"])
  })

  it("gives an overlapping line to the older note even when it starts later in the episode", () => {
    const placed = [
      { id: "old", range: { start: 3, end: 5 } },
      { id: "new", range: { start: 1, end: 3 } },
    ]
    expect(lineOwners(6, placed)).toEqual([null, "new", "new", "old", "old", "old"])
  })
})

describe("tapLine", () => {
  const none: PlacedNote[] = []

  it("starts a selection on the tapped line", () => {
    expect(tapLine(null, 4, none)).toEqual({ start: 4, end: 4 })
  })

  it("extends to a line outside the selection, however far", () => {
    expect(tapLine({ start: 4, end: 4 }, 6, none)).toEqual({ start: 4, end: 6 })
    expect(tapLine({ start: 4, end: 6 }, 1, none)).toEqual({ start: 1, end: 6 })
    expect(tapLine({ start: 4, end: 4 }, 54, none)).toEqual({ start: 4, end: 54 })
  })

  it("drops the first or last line", () => {
    expect(tapLine({ start: 4, end: 6 }, 4, none)).toEqual({ start: 5, end: 6 })
    expect(tapLine({ start: 4, end: 6 }, 6, none)).toEqual({ start: 4, end: 5 })
  })

  it("keeps the selection when the tap is in its middle", () => {
    expect(tapLine({ start: 4, end: 6 }, 5, none)).toEqual({ start: 4, end: 6 })
  })

  it("clears the selection when the tap is on its only line", () => {
    expect(tapLine({ start: 4, end: 4 }, 4, none)).toBeNull()
  })

  it("takes in the whole of a note it reaches", () => {
    const placed = [{ id: "a", range: { start: 8, end: 11 } }]
    expect(tapLine({ start: 4, end: 4 }, 9, placed)).toEqual({ start: 4, end: 11 })
    expect(tapLine(null, 10, placed)).toEqual({ start: 8, end: 11 })
  })

  it("keeps taking in notes the growth reaches", () => {
    const placed = [
      { id: "a", range: { start: 8, end: 11 } },
      { id: "b", range: { start: 11, end: 14 } },
    ]
    expect(tapLine({ start: 4, end: 4 }, 8, placed)).toEqual({ start: 4, end: 14 })
  })

  it("does not grow back a note the reader trimmed when extending the other way", () => {
    const placed = [{ id: "a", range: { start: 4, end: 6 } }]
    expect(tapLine({ start: 5, end: 6 }, 9, placed)).toEqual({ start: 5, end: 9 })
  })
})

describe("notesIn", () => {
  const placed = [
    { id: "old", range: { start: 2, end: 3 } },
    { id: "new", range: { start: 6, end: 7 } },
  ]

  it("lists the notes a selection touches, in their order", () => {
    expect(notesIn({ start: 3, end: 6 }, placed).map(note => note.id)).toEqual(["old", "new"])
    expect(notesIn({ start: 4, end: 5 }, placed)).toEqual([])
  })
})

describe("mergedBody", () => {
  it("joins the notes' words oldest first and skips empty ones", () => {
    expect(mergedBody(["First.", "  ", "Second."])).toBe("First.\n\nSecond.")
    expect(mergedBody([])).toBe("")
  })
})
