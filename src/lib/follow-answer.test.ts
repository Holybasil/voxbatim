import { describe, expect, it } from "vitest"

import { type FollowGeometry, followTop } from "./follow-answer"

const LINE = 24
const PAD = 24

const at = (geometry: Partial<FollowGeometry>): FollowGeometry => ({
  scrollTop: 0,
  maxTop: 0,
  questionTop: 400,
  answerTop: 460,
  padTop: PAD,
  visible: 700,
  line: LINE,
  ...geometry,
})

describe("followTop", () => {
  it("follows to the bottom while the question is still below the top", () => {
    expect(followTop(at({ scrollTop: 100, maxTop: 250 }))).toBe(250)
  })

  it("stops where the question meets the top", () => {
    expect(followTop(at({ scrollTop: 300, maxTop: 900 }))).toBe(400 - PAD)
  })

  it("never pulls the view back up", () => {
    expect(followTop(at({ scrollTop: 600, maxTop: 900 }))).toBeNull()
  })

  it("stays put once it is at the target", () => {
    expect(followTop(at({ scrollTop: 400 - PAD, maxTop: 900 }))).toBeNull()
  })

  it("shows the first lines of the answer when the question is taller than the view", () => {
    const answerTop = 400 + 1200
    expect(followTop(at({ scrollTop: 300, maxTop: 3000, answerTop }))).toBe(972)
  })

  it("stops at the question while the answer has not started", () => {
    expect(followTop(at({ scrollTop: 0, maxTop: 900, answerTop: null }))).toBe(400 - PAD)
  })

  it("goes to the bottom when no question is found", () => {
    expect(followTop(at({ scrollTop: 0, maxTop: 900, questionTop: null, answerTop: null }))).toBe(900)
  })

  it("does nothing when everything fits", () => {
    expect(followTop(at({ scrollTop: 0, maxTop: 0 }))).toBeNull()
  })
})
