import assert from "node:assert/strict"
import { describe, it } from "node:test"

import { BLUR_SIDE, blurPlaceholder, isCoverBlur } from "./cover-blur.ts"

const grid = "a1b2c3".repeat(BLUR_SIDE * BLUR_SIDE)

describe("blurPlaceholder", () => {
  it("draws every cell of a grid into an SVG data URL", () => {
    const url = blurPlaceholder(grid)
    assert.ok(url.startsWith("data:image/svg+xml"))
    const svg = decodeURIComponent(url.slice(url.indexOf(",") + 1))
    assert.equal(svg.match(/<rect /g)?.length, BLUR_SIDE * BLUR_SIDE)
    assert.ok(svg.includes('fill="#a1b2c3"'))
  })

  it("falls back to no placeholder for a missing or malformed grid", () => {
    assert.equal(blurPlaceholder(undefined), "empty")
    assert.equal(blurPlaceholder("zz"), "empty")
    assert.equal(blurPlaceholder(grid.slice(6)), "empty")
  })

  it("accepts only lowercase hex of the right length", () => {
    assert.equal(isCoverBlur(grid), true)
    assert.equal(isCoverBlur(grid.toUpperCase()), false)
  })
})
