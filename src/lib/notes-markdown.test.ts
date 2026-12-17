import { describe, expect, it } from "vitest"

import type { KnowledgeNote } from "./knowledge-note"
import { noteSpan, notesMarkdown } from "./notes-markdown"
import type { SentenceRow } from "./sentence-audio"

const row = (text: string, minute: number): SentenceRow => ({
  startTime: `00:${String(minute).padStart(2, "0")}:00.000`,
  endTime: `00:${String(minute).padStart(2, "0")}:30.000`,
  text,
})

const rows = [
  row("Before the note starts here.", 1),
  row("First line of the note, said slowly.", 2),
  row("Second line of the note, said quickly.", 3),
  row("After the note ends here.", 4),
  row("A later single line worth keeping.", 5),
]

const note = (id: string, texts: string[], body: string, slug = "ep-a"): KnowledgeNote => ({
  id,
  slug,
  firstOccurrence: 0,
  lines: texts.map(text => ({ text, zh: "中文" })),
  body,
  createdAt: "2026-11-25T10:00:00.000Z",
  updatedAt: "2026-11-25T10:00:00.000Z",
})

const episodes = {
  "ep-a": { name: "Episode A", publisher: "Show A", rows },
  "ep-b": { name: "Episode B", publisher: "Show B", rows: [row("Only line in B.", 0)] },
}

const episodeOf = (slug: string) => episodes[slug as keyof typeof episodes]

describe("noteSpan", () => {
  it("is the first line's start alone for one line", () => {
    expect(noteSpan(rows, { start: 4, end: 4 })).toBe("05:00")
  })

  it("is the first and last lines' starts for several lines", () => {
    expect(noteSpan(rows, { start: 1, end: 2 })).toBe("02:00 – 03:00")
  })

  it("is null without rows, a range or the line", () => {
    expect(noteSpan(null, { start: 1, end: 2 })).toBeNull()
    expect(noteSpan(rows, null)).toBeNull()
    expect(noteSpan(rows, { start: 9, end: 9 })).toBeNull()
  })
})

describe("notesMarkdown", () => {
  it("quotes only the note's lines, bold, and follows with the note", () => {
    const markdown = notesMarkdown(
      [note("n1", ["First line of the note, said slowly.", "Second line of the note, said quickly."], "Why.")],
      episodeOf,
    )
    expect(markdown).toBe(
      [
        "## Episode A",
        "Show A",
        "",
        "**02:00 – 03:00** · [Listen](http://localhost:3001/podcasts/ep-a?from=First+line+of+the+note%2C)",
        "",
        "> **First line of the note, said slowly.**",
        "> **Second line of the note, said quickly.**",
        "",
        "Why.",
      ].join("\n"),
    )
    expect(markdown).not.toContain("Before the note")
    expect(markdown).not.toContain("After the note")
  })

  it("leaves the translation, ids and dates out", () => {
    const markdown = notesMarkdown([note("note-id-1", ["A later single line worth keeping."], "")], episodeOf)
    expect(markdown).not.toContain("中文")
    expect(markdown).not.toContain("note-id-1")
    expect(markdown).not.toContain("2026")
  })

  it("groups by episode and orders by time inside one", () => {
    const markdown = notesMarkdown(
      [
        note("late", ["A later single line worth keeping."], "late"),
        note("b", ["Only line in B."], "b", "ep-b"),
        note("early", ["First line of the note, said slowly."], "early"),
      ],
      episodeOf,
    )
    expect(markdown.indexOf("## Episode A")).toBeLessThan(markdown.indexOf("## Episode B"))
    expect(markdown.indexOf("early")).toBeLessThan(markdown.indexOf("late"))
    expect(markdown.indexOf("late")).toBeLessThan(markdown.indexOf("## Episode B"))
  })

  it("puts a note whose lines are gone last in its episode, with no time", () => {
    const markdown = notesMarkdown(
      [
        note("gone", ["A line the captions lost."], "gone"),
        note("kept", ["A later single line worth keeping."], "kept"),
      ],
      episodeOf,
    )
    expect(markdown.indexOf("kept")).toBeLessThan(markdown.indexOf("gone"))
    expect(markdown).toContain(
      "[Listen](http://localhost:3001/podcasts/ep-a)\n\n> **A line the captions lost.**\n\ngone",
    )
  })

  it("still exports notes whose captions have not loaded", () => {
    const markdown = notesMarkdown([note("n", ["Anything."], "")], () => ({ name: "E", publisher: "", rows: null }))
    expect(markdown).toBe("## E\n\n[Listen](http://localhost:3001/podcasts/ep-a)\n\n> **Anything.**")
  })
})
