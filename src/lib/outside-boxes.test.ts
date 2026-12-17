import { describe, expect, it } from "vitest"

import { outsideBoxes } from "./outside-boxes"

const left = { left: 30, top: 80, right: 460, bottom: 120 }
const right = { left: 480, top: 80, right: 1150, bottom: 600 }

describe("outsideBoxes", () => {
  it("is outside everywhere when nothing is shown", () => {
    expect(outsideBoxes({ x: 100, y: 100 }, [])).toBe(true)
    expect(outsideBoxes({ x: 0, y: 0 }, [{ left: 0, top: 0, right: 0, bottom: 0 }])).toBe(true)
  })

  it("treats every box as one: the space under the shorter column is inside", () => {
    expect(outsideBoxes({ x: 100, y: 400 }, [left, right])).toBe(false)
    expect(outsideBoxes({ x: 470, y: 100 }, [left, right])).toBe(false)
  })

  it("is outside beside, above and below the content", () => {
    expect(outsideBoxes({ x: 10, y: 100 }, [left, right])).toBe(true)
    expect(outsideBoxes({ x: 1160, y: 100 }, [left, right])).toBe(true)
    expect(outsideBoxes({ x: 600, y: 70 }, [left, right])).toBe(true)
    expect(outsideBoxes({ x: 600, y: 601 }, [left, right])).toBe(true)
  })
})
