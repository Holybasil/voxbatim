const NOTE_LINE_SLACK = 4

interface NoteAnchor {
  texts: readonly string[]
  firstOccurrence: number
}

export interface LineRange {
  start: number
  end: number
}

export type Row = { text: string }

const indexesOf = (rows: readonly Row[], text: string) =>
  rows.flatMap((row, index) => (row.text === text ? [index] : []))

const runsAt = (rows: readonly Row[], texts: readonly string[], start: number) =>
  texts.every((text, offset) => rows[start + offset]?.text === text)

const preferred = (starts: number[], firstOccurrence: number) => {
  const own = starts[firstOccurrence]
  return own === undefined ? starts : [own, ...starts.filter(start => start !== own)]
}

export const locateNote = (rows: readonly Row[], anchor: NoteAnchor): LineRange | null => {
  const { texts } = anchor
  if (texts.length === 0) return null
  const starts = preferred(indexesOf(rows, texts[0]), anchor.firstOccurrence)

  const whole = starts.find(start => runsAt(rows, texts, start))
  if (whole !== undefined) return { start: whole, end: whole + texts.length - 1 }

  const last = texts[texts.length - 1]
  for (const start of starts) {
    const limit = Math.min(rows.length, start + texts.length + NOTE_LINE_SLACK)
    for (let end = start; end < limit; end++) {
      if (rows[end].text === last) return { start, end }
    }
  }
  return null
}
