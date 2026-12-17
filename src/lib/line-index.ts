import { transToSeconds } from "@/utils"

interface TimedLine {
  startTime: string
  endTime: string
}

export interface LineCursor {
  current: number
}

export const lineIndexAt = (
  lines: readonly TimedLine[],
  playhead: number,
  cursor: LineCursor,
  onGap: (nextStart: string) => void = () => {},
): number => {
  if (playhead < transToSeconds(lines[cursor.current]?.startTime ?? "00:00.000")) cursor.current = 0
  let i = cursor.current
  while (lines[i]) {
    const line = lines[i]
    const next = lines[i + 1]
    if (next && playhead >= transToSeconds(next.startTime) && playhead < transToSeconds(next.endTime)) {
      cursor.current = i + 1
      return i + 1
    } else if (playhead < transToSeconds(line.endTime)) {
      cursor.current = i
      return i
    } else if (next && playhead < transToSeconds(next.startTime)) {
      onGap(next.startTime)
    }
    i++
  }
  return Math.max(0, lines.length - 1)
}
