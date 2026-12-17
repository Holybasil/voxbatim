import { describe, expect, it } from "vitest"

import { scrollsToward } from "./drag-hold"

const box = (scrollTop: number) => ({ scrollTop, clientHeight: 100, scrollHeight: 300 })

describe("scrollsToward", () => {
  it("lets a box with room move the way the finger drags", () => {
    expect(scrollsToward(box(100), 10)).toBe(true)
    expect(scrollsToward(box(100), -10)).toBe(true)
  })

  it("holds a box at its top dragged down and at its bottom dragged up", () => {
    expect(scrollsToward(box(0), 10)).toBe(false)
    expect(scrollsToward(box(200), -10)).toBe(false)
  })

  it("holds a box that has nothing to scroll", () => {
    expect(scrollsToward({ scrollTop: 0, clientHeight: 100, scrollHeight: 100 }, -10)).toBe(false)
  })

  it("holds a drag outside any box", () => {
    expect(scrollsToward(null, -10)).toBe(false)
  })

  it("lets a box take a move that has not gone anywhere yet", () => {
    expect(scrollsToward(box(0), 0)).toBe(true)
  })
})
