import { describe, expect, it } from "vitest"

import { createPodcastStore } from "./podcast"

describe("changeLineIndex", () => {
  it("notifies nobody when the line is unchanged", () => {
    const store = createPodcastStore()
    let calls = 0
    store.subscribe(() => calls++)
    store.getState().changeLineIndex(0)
    expect(calls).toBe(0)
  })

  it("notifies once for a new line", () => {
    const store = createPodcastStore()
    let calls = 0
    store.subscribe(() => calls++)
    store.getState().changeLineIndex(3)
    store.getState().changeLineIndex(3)
    expect(calls).toBe(1)
    expect(store.getState().lineIndex).toBe(3)
  })
})
