import { formatClock, transToSeconds } from "@/utils"

import { type LineRange, locateNote } from "../../shared/note-lines.ts"
import { type KnowledgeNote, noteAnchor } from "./knowledge-note"
import { noteLink } from "./note-link"
import type { SentenceRow } from "./sentence-audio"
import { PRODUCTION_ORIGIN } from "./site-origin"

export interface MarkdownEpisode {
  name: string
  publisher: string
  rows: SentenceRow[] | null
}

const clock = (row: SentenceRow) => formatClock(transToSeconds(row.startTime))

export const noteSpan = (rows: readonly SentenceRow[] | null, range: LineRange | null) => {
  const first = range && rows?.[range.start]
  const last = range && rows?.[range.end]
  if (!first || !last) return null
  return first === last ? clock(first) : `${clock(first)} – ${clock(last)}`
}

const quoted = (lines: string[]) => lines.map(line => `> ${line}`).join("\n")

const noteBlock = (slug: string, note: KnowledgeNote, rows: SentenceRow[] | null, range: LineRange | null) => {
  const time = noteSpan(rows, range)
  if (!rows || !range || !time) {
    const link = `${PRODUCTION_ORIGIN}/podcasts/${slug}`
    const body = quoted(note.lines.map(line => `**${line.text}**`))
    return [`[Listen](${link})`, body, note.body.trim()].filter(Boolean).join("\n\n")
  }
  const lines = rows.slice(range.start, range.end + 1).map(row => `**${row.text}**`)
  return [`**${time}** · [Listen](${noteLink(slug, rows, range.start)})`, quoted(lines), note.body.trim()]
    .filter(Boolean)
    .join("\n\n")
}

export const notesMarkdown = (
  notes: readonly KnowledgeNote[],
  episodeOf: (slug: string) => MarkdownEpisode | undefined,
) => {
  const slugs = [...new Set(notes.map(note => note.slug))]
  return slugs
    .map(slug => {
      const episode = episodeOf(slug)
      const rows = episode?.rows ?? null
      const placed = notes
        .filter(note => note.slug === slug)
        .map(note => ({ note, range: rows ? locateNote(rows, noteAnchor(note)) : null }))
        .toSorted((a, b) => (a.range?.start ?? Infinity) - (b.range?.start ?? Infinity))
      const heading = [`## ${episode?.name ?? slug}`, episode?.publisher].filter(Boolean).join("\n")
      return [heading, ...placed.map(({ note, range }) => noteBlock(slug, note, rows, range))].join("\n\n")
    })
    .join("\n\n")
}
