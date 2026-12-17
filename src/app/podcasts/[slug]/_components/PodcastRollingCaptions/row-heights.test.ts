import { describe, expect, it, vi } from "vitest"

import { TAIL_CLASS } from "./row-heights"

vi.mock("@/lib/fonts", () => ({ caption: { className: "" } }))

describe("TAIL_CLASS", () => {
  it("aligns the drawer button to the middle, so it never inflates the line box", () => {
    expect(TAIL_CLASS.split(/\s+/)).toContain("align-middle")
  })
})
