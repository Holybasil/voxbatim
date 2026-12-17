import { describe, expect, it } from "vitest"

import { followFrames } from "./frame-line"

const LINES = [
  { startTime: "00:00:00.000", endTime: "00:00:02.000" },
  { startTime: "00:00:02.000", endTime: "00:00:04.000" },
  { startTime: "00:00:05.000", endTime: "00:00:07.000" },
  { startTime: "00:00:07.000", endTime: "00:00:09.000" },
]

describe("followFrames", () => {
  it("reports nothing while the clock reads the same, as when paused", () => {
    const frame = followFrames(1.5, 0)
    expect(frame(LINES, 1.5)).toEqual({ line: 0, changed: false })
    expect(frame(LINES, 1.5)).toEqual({ line: 0, changed: false })
  })

  it("reports the next line on the frame the clock reaches its start", () => {
    const frame = followFrames(1.98, 0)
    expect(frame(LINES, 1.999)).toEqual({ line: 0, changed: false })
    expect(frame(LINES, 2)).toEqual({ line: 1, changed: true })
    expect(frame(LINES, 2.016)).toEqual({ line: 1, changed: false })
  })

  it("moves from one line to the next where they share an instant", () => {
    const frame = followFrames(6.9, 2)
    expect(frame(LINES, 7)).toEqual({ line: 3, changed: true })
  })

  it("follows the clock back after a seek", () => {
    const frame = followFrames(8, 3)
    expect(frame(LINES, 0.5)).toEqual({ line: 0, changed: true })
    expect(frame(LINES, 2.5)).toEqual({ line: 1, changed: true })
  })

  it("keeps the line it was given while the clock still reads what it read at the start", () => {
    const frame = followFrames(0, 3)
    expect(frame(LINES, 0)).toEqual({ line: 3, changed: false })
    expect(frame(LINES, 7.5)).toEqual({ line: 3, changed: false })
    expect(frame(LINES, 0.5)).toEqual({ line: 0, changed: true })
  })

  it("reports the line after a gap between lines while the clock is inside the gap", () => {
    const frame = followFrames(3.9, 1)
    expect(frame(LINES, 4.5)).toEqual({ line: 2, changed: true })
    expect(frame(LINES, 4.6)).toEqual({ line: 2, changed: false })
  })
})
