import { describe, expect, it } from "vitest"

import { lineIndexAt } from "./line-index"

const LINES = [
  { startTime: "00:00:00.000", endTime: "00:00:02.000" },
  { startTime: "00:00:02.000", endTime: "00:00:04.000" },
  { startTime: "00:00:05.000", endTime: "00:00:07.000" },
  { startTime: "00:00:07.000", endTime: "00:00:09.000" },
]

describe("lineIndexAt", () => {
  it("finds the line the playhead is in and writes the cursor back", () => {
    const cursor = { current: 0 }
    expect(lineIndexAt(LINES, 3, cursor)).toBe(1)
    expect(cursor.current).toBe(1)
  })

  it("skips a gap forward to the next line's start, seeking only once", () => {
    const cursor = { current: 0 }
    const seeks: string[] = []
    expect(lineIndexAt(LINES, 4.5, cursor, start => seeks.push(start))).toBe(2)
    expect(seeks).toEqual(["00:00:05.000"])
  })

  it("asks to skip the gap again each time it is called from inside it", () => {
    const cursor = { current: 0 }
    const seeks: string[] = []
    for (let k = 0; k < 3; k++) expect(lineIndexAt(LINES, 4.5, cursor, start => seeks.push(start))).toBe(2)
    expect(seeks).toEqual(["00:00:05.000", "00:00:05.000", "00:00:05.000"])
  })

  it("scans forward from the cursor, never from the first line", () => {
    const read: number[] = []
    const lines = LINES.map((line, index) => ({
      get startTime() {
        read.push(index)
        return line.startTime
      },
      get endTime() {
        read.push(index)
        return line.endTime
      },
    }))
    const cursor = { current: 2 }
    expect(lineIndexAt(lines, 7.5, cursor)).toBe(3)
    expect(cursor.current).toBe(3)
    expect(Math.min(...read)).toBe(2)
  })

  it("resets the cursor when the playhead moves before it", () => {
    const cursor = { current: 3 }
    expect(lineIndexAt(LINES, 1, cursor)).toBe(0)
    expect(cursor.current).toBe(0)
  })

  it("returns the last line past the end", () => {
    const cursor = { current: 0 }
    expect(lineIndexAt(LINES, 60, cursor)).toBe(3)
  })

  it("returns 0 for an empty transcript", () => {
    expect(lineIndexAt([], 10, { current: 0 })).toBe(0)
  })
})
