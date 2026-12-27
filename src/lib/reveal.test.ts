import { describe, expect, it } from "vitest"

import { revealTop } from "./reveal"

const pane = { scrollTop: 400, clientHeight: 600, scrollHeight: 4000, topInset: 24, bottomInset: 56 }

describe("revealTop", () => {
  it("leaves a card that already sits clear of both edges", () => {
    expect(revealTop({ ...pane, cardTop: 500, cardHeight: 300 })).toBeNull()
  })

  it("brings a card cut by the bottom edge up until its bottom clears it", () => {
    expect(revealTop({ ...pane, cardTop: 800, cardHeight: 300 })).toBe(800 + 300 - (600 - 56))
  })

  it("brings a card cut by the top edge down until its top clears it", () => {
    expect(revealTop({ ...pane, cardTop: 380, cardHeight: 300 })).toBe(380 - 24)
  })

  it("puts the top of a card taller than the pane under the top edge", () => {
    expect(revealTop({ ...pane, cardTop: 700, cardHeight: 900 })).toBe(700 - 24)
    expect(revealTop({ ...pane, cardTop: 300, cardHeight: 900 })).toBe(300 - 24)
  })

  it("leaves a tall card whose top is already under the top edge", () => {
    expect(revealTop({ ...pane, cardTop: 424, cardHeight: 900 })).toBeNull()
  })

  it("never asks for a negative scroll position", () => {
    expect(revealTop({ ...pane, scrollTop: 10, cardTop: 0, cardHeight: 200 })).toBe(0)
  })

  it("never asks for more than the pane can scroll", () => {
    const end = { ...pane, scrollHeight: 1200, cardTop: 850, cardHeight: 310 }
    expect(revealTop(end)).toBe(600)
    expect(revealTop({ ...end, scrollTop: 600 })).toBeNull()
  })
})
