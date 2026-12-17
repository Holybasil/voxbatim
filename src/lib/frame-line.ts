import { type LineCursor, lineIndexAt } from "@/lib/line-index"

interface TimedLine {
  startTime: string
  endTime: string
}

export interface FrameLine {
  line: number
  changed: boolean
}

export const followFrames = (firstReading: number, firstLine: number) => {
  let reading = firstReading
  let line = firstLine
  const cursor: LineCursor = { current: firstLine }
  return (lines: readonly TimedLine[], seconds: number): FrameLine => {
    if (seconds === reading) return { line, changed: false }
    reading = seconds
    const next = lineIndexAt(lines, seconds, cursor)
    const changed = next !== line
    line = next
    return { line, changed }
  }
}
