/**
 * Reading and writing index.csv. Pure string handling plus one readFileSync / writeFileSync.
 *
 * Contract: semicolon-separated, fixed header, text field quoted (inner quotes doubled),
 * and **no trailing newline**.
 */
import { readFileSync, writeFileSync } from "node:fs"

export interface CsvRow {
  startTime: string
  endTime: string
  text: string
}

export const CSV_HEADER = "Start Timestamp;End Timestamp;Transcript"

const csvCell = (s: string) => `"${s.replace(/"/g, '""')}"`

/**
 * Parse index.csv into rows.
 *
 * Only the first two semicolons are separators — the transcript is the rest of the line, so a
 * semicolon inside the text needs no escaping and splitting on every `;` would corrupt it.
 */
export function readCsv(path: string): CsvRow[] {
  const [header, ...lines] = readFileSync(path, "utf-8").split("\n")
  if (header !== CSV_HEADER) throw new Error(`${path}: unexpected header ${JSON.stringify(header)}`)

  return lines.filter(Boolean).map(line => {
    const first = line.indexOf(";")
    const second = line.indexOf(";", first + 1)
    if (first === -1 || second === -1) throw new Error(`${path}: malformed row ${JSON.stringify(line.slice(0, 60))}`)
    const cell = line.slice(second + 1)
    const quoted = cell.startsWith('"') && cell.endsWith('"') && cell.length >= 2
    return {
      startTime: line.slice(0, first),
      endTime: line.slice(first + 1, second),
      text: quoted ? cell.slice(1, -1).replace(/""/g, '"') : cell,
    }
  })
}

export function writeCsv(path: string, sentences: CsvRow[]) {
  const lines = [CSV_HEADER]
  for (const s of sentences) lines.push(`${s.startTime};${s.endTime};${csvCell(s.text)}`)
  // No trailing newline: Papa.parse(header:true) turns one into a row with startTime:'',
  // which makes transToSeconds(undefined) throw. The hand-made CSVs have none either.
  writeFileSync(path, lines.join("\n"))
}
