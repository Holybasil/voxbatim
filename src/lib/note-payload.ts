import type { NoteLine } from "./knowledge-note"
import { MAX_ID_LENGTH, MAX_SENTENCE_LENGTH, optionalText, text } from "./units-payload"

export const MAX_NOTE_BODY = 2000

export interface IncomingNote {
  id: string
  slug: string
  firstOccurrence: number
  lines: NoteLine[]
  body: string
  absorb: string[]
}

export interface IncomingNoteBody {
  id: string
  body: string
}

const record = (body: unknown) => (typeof body === "object" && body !== null ? (body as Record<string, unknown>) : null)

const noteBody = (value: unknown) => (typeof value === "string" && value.length <= MAX_NOTE_BODY ? value : null)

const line = (value: unknown): NoteLine | null => {
  const raw = record(value)
  if (!raw) return null
  const lineText = text(raw.text, MAX_SENTENCE_LENGTH)
  const zh = optionalText(raw.zh, MAX_SENTENCE_LENGTH)
  if (!lineText || zh === undefined) return null
  return { text: lineText, zh }
}

export const parseNotePayload = (body: unknown): IncomingNote | null => {
  const raw = record(body)
  if (!raw) return null
  const id = text(raw.id, MAX_ID_LENGTH)
  const slug = text(raw.slug, MAX_ID_LENGTH)
  const note = noteBody(raw.body)
  if (!id || !slug || note === null) return null

  const firstOccurrence = raw.firstOccurrence
  if (!Number.isInteger(firstOccurrence) || (firstOccurrence as number) < 0) return null

  if (!Array.isArray(raw.lines) || raw.lines.length < 1) return null
  const lines = raw.lines.map(line)
  if (!lines.every((parsed): parsed is NoteLine => parsed !== null)) return null

  const listed = raw.absorb ?? []
  if (!Array.isArray(listed)) return null
  const ids = listed.map(entry => text(entry, MAX_ID_LENGTH))
  if (!ids.every((parsed): parsed is string => parsed !== null)) return null
  const absorb = [...new Set(ids)].filter(other => other !== id)

  return { id, slug, firstOccurrence: firstOccurrence as number, lines, body: note, absorb }
}

export const parseNoteBodyPayload = (body: unknown): IncomingNoteBody | null => {
  const raw = record(body)
  if (!raw) return null
  const id = text(raw.id, MAX_ID_LENGTH)
  const note = noteBody(raw.body)
  return id && note !== null ? { id, body: note } : null
}
