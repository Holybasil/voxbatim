import type { LineRange } from "../../shared/note-lines.ts"
import type { KnowledgeNote } from "./knowledge-note"

export interface EpisodeNoteGroup {
  slug: string
  count: number
}

export const episodeNoteGroups = (notes: readonly KnowledgeNote[]): EpisodeNoteGroup[] => {
  const groups = new Map<string, { count: number; latest: string }>()
  for (const note of notes) {
    const group = groups.get(note.slug)
    if (!group) groups.set(note.slug, { count: 1, latest: note.createdAt })
    else {
      group.count += 1
      if (note.createdAt > group.latest) group.latest = note.createdAt
    }
  }
  return [...groups]
    .toSorted(([, a], [, b]) => (a.latest < b.latest ? 1 : a.latest > b.latest ? -1 : 0))
    .map(([slug, { count }]) => ({ slug, count }))
}

const byCreated = (a: KnowledgeNote, b: KnowledgeNote) =>
  a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0

export const orderEpisodeNotes = <Note extends KnowledgeNote>(
  notes: readonly Note[],
  rangeOf: (note: Note) => LineRange | null,
): Note[] =>
  notes
    .map(note => ({ note, start: rangeOf(note)?.start ?? Infinity }))
    .toSorted((a, b) => a.start - b.start || byCreated(a.note, b.note))
    .map(({ note }) => note)
