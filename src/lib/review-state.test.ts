import { State } from "ts-fsrs"
import { describe, expect, it } from "vitest"

import { isReviewState } from "./review-state"

describe("isReviewState", () => {
  it("matches ts-fsrs's own Review state and no other", () => {
    for (const state of Object.values(State)) {
      expect(isReviewState(state)).toBe(state === State.Review)
    }
  })
})
