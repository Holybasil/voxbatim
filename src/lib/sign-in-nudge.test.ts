import { describe, expect, it } from "vitest"

import { shouldNudge } from "./sign-in-nudge"

const OPENS = {
  status: "signed-out",
  dismissed: false,
  shownThisVisit: false,
  searchOpen: false,
  visible: true,
} as const

describe("shouldNudge", () => {
  it("opens for a reader found signed out who has not seen it this visit", () => {
    expect(shouldNudge(OPENS)).toBe(true)
  })

  it("never opens for someone signed in, or before anyone knows", () => {
    expect(shouldNudge({ ...OPENS, status: "signed-in" })).toBe(false)
    expect(shouldNudge({ ...OPENS, status: "unknown" })).toBe(false)
  })

  it("stays shut after Not now, after it was shown this visit, while search is open, or on the hidden avatar", () => {
    expect(shouldNudge({ ...OPENS, dismissed: true })).toBe(false)
    expect(shouldNudge({ ...OPENS, shownThisVisit: true })).toBe(false)
    expect(shouldNudge({ ...OPENS, searchOpen: true })).toBe(false)
    expect(shouldNudge({ ...OPENS, visible: false })).toBe(false)
  })
})
