import { type LineRange } from "../../shared/note-lines.ts"

export interface PlacedNote {
  id: string
  range: LineRange
}

export const lineOwners = (rowCount: number, placed: readonly PlacedNote[]) => {
  const owners: (string | null)[] = Array.from({ length: rowCount }, () => null)
  for (const { id, range } of placed) {
    for (let line = range.start; line <= range.end && line < rowCount; line++) owners[line] ??= id
  }
  return owners
}

const overlaps = (a: LineRange, b: LineRange) => a.start <= b.end && b.start <= a.end

export const notesIn = <Note extends PlacedNote>(range: LineRange, placed: readonly Note[]) =>
  placed.filter(note => overlaps(note.range, range))

const grow = (range: LineRange, added: LineRange, placed: readonly PlacedNote[]): LineRange => {
  let current = range
  let fresh = [added]
  while (fresh.length > 0) {
    const reached = placed.filter(note => fresh.some(lines => overlaps(note.range, lines)))
    const start = Math.min(current.start, ...reached.map(note => note.range.start))
    const end = Math.max(current.end, ...reached.map(note => note.range.end))
    fresh = [
      ...(start < current.start ? [{ start, end: current.start - 1 }] : []),
      ...(end > current.end ? [{ start: current.end + 1, end }] : []),
    ]
    current = { start, end }
  }
  return current
}

export const tapLine = (selection: LineRange | null, line: number, placed: readonly PlacedNote[]): LineRange | null => {
  if (!selection) {
    const only = { start: line, end: line }
    return grow(only, only, placed)
  }
  if (line < selection.start) {
    return grow({ start: line, end: selection.end }, { start: line, end: selection.start - 1 }, placed)
  }
  if (line > selection.end) {
    return grow({ start: selection.start, end: line }, { start: selection.end + 1, end: line }, placed)
  }
  if (selection.start === selection.end) return null
  if (line === selection.start) return { start: line + 1, end: selection.end }
  if (line === selection.end) return { start: selection.start, end: line - 1 }
  return selection
}

export const mergedBody = (bodies: readonly string[]) => bodies.filter(body => body.trim() !== "").join("\n\n")
