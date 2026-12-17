import { describe, expect, it } from "vitest"

import type { LineRange } from "../../shared/note-lines.ts"
import type { KnowledgeNote } from "./knowledge-note"
import { episodeNoteGroups, orderEpisodeNotes } from "./notes-by-episode"

const note = (id: string, slug: string, createdAt: string): KnowledgeNote => ({
  id,
  slug,
  firstOccurrence: 0,
  lines: [{ text: `Line of ${id}.`, zh: null }],
  body: "",
  createdAt,
  updatedAt: createdAt,
})

describe("episodeNoteGroups", () => {
  it("gives each episode one row with its note count, the episode noted most recently first", () => {
    const notes = [
      note("a1", "a", "2026-12-01T10:00:00.000Z"),
      note("b1", "b", "2026-12-02T10:00:00.000Z"),
      note("a2", "a", "2026-12-03T10:00:00.000Z"),
      note("c1", "c", "2026-11-30T10:00:00.000Z"),
      note("b2", "b", "2026-11-29T10:00:00.000Z"),
    ]
    expect(episodeNoteGroups(notes)).toEqual([
      { slug: "a", count: 2 },
      { slug: "b", count: 2 },
      { slug: "c", count: 1 },
    ])
  })

  it("has no rows without notes", () => {
    expect(episodeNoteGroups([])).toEqual([])
  })
})

describe("orderEpisodeNotes", () => {
  const ranges = new Map<string, LineRange | null>([
    ["late", { start: 40, end: 41 }],
    ["early", { start: 3, end: 3 }],
    ["gone-new", null],
    ["gone-old", null],
  ])
  const rangeOf = (entry: KnowledgeNote) => ranges.get(entry.id) ?? null

  it("orders notes by where they sit in the episode, then the ones not found by when they were written", () => {
    const notes = [
      note("gone-new", "a", "2026-12-03T10:00:00.000Z"),
      note("late", "a", "2026-12-01T10:00:00.000Z"),
      note("gone-old", "a", "2026-11-01T10:00:00.000Z"),
      note("early", "a", "2026-12-02T10:00:00.000Z"),
    ]
    expect(orderEpisodeNotes(notes, rangeOf).map(entry => entry.id)).toEqual(["early", "late", "gone-old", "gone-new"])
  })

  it("orders by when they were written when the captions are not there", () => {
    const notes = [note("late", "a", "2026-12-01T10:00:00.000Z"), note("early", "a", "2026-11-01T10:00:00.000Z")]
    expect(orderEpisodeNotes(notes, () => null).map(entry => entry.id)).toEqual(["early", "late"])
  })
})
