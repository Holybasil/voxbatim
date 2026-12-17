import { describe, expect, it } from "vitest"

import {
  SCROLL_INTENT_THRESHOLD,
  type ScrollIntentEvent,
  type ScrollIntentState,
  initialScrollIntent,
  nextScrollIntent,
} from "./scroll-intent"

const HEADER = 100

const play = (events: ScrollIntentEvent[], from: ScrollIntentState = initialScrollIntent(400)) =>
  events.reduce((state, event) => nextScrollIntent(state, event, HEADER), from)

const read = (delta: number, top: number): ScrollIntentEvent[] => [
  { type: "intent", delta },
  { type: "scroll", top },
]

describe("nextScrollIntent", () => {
  it("hides once the reader has scrolled down past the threshold", () => {
    expect(play(read(SCROLL_INTENT_THRESHOLD, 406)).hidden).toBe(true)
  })

  it("ignores movement under the threshold", () => {
    expect(play(read(SCROLL_INTENT_THRESHOLD - 1, 405)).hidden).toBe(false)
  })

  it("adds up small steps of one gesture", () => {
    expect(play([...read(3, 403), ...read(3, 406)]).hidden).toBe(true)
  })

  it("shows again on scrolling back up past the threshold", () => {
    const hidden = play(read(40, 440))
    expect(play(read(-4, 436), hidden).hidden).toBe(true)
    expect(play([...read(-4, 436), ...read(-4, 432)], hidden).hidden).toBe(false)
  })

  it("always shows within a header's height of the top", () => {
    const hidden = play(read(40, 440))
    expect(play([{ type: "scroll", top: HEADER - 1 }], hidden).hidden).toBe(false)
    expect(play(read(40, 60), initialScrollIntent(20)).hidden).toBe(false)
  })

  it("treats an overscroll above the top as the top", () => {
    const hidden = play(read(40, 440))
    expect(play([{ type: "scroll", top: -30 }], hidden).hidden).toBe(false)
  })

  it("never decides from scroll positions alone, so a virtual list moving scrollTop changes nothing", () => {
    const shown = play([
      { type: "scroll", top: 480 },
      { type: "scroll", top: 900 },
    ])
    expect(shown.hidden).toBe(false)
    const hidden = play(read(40, 440))
    expect(play([{ type: "scroll", top: 300 }], hidden).hidden).toBe(true)
  })

  it("does not hide when the input moved nothing, such as dragging the graph canvas", () => {
    expect(play([{ type: "intent", delta: 40 }]).hidden).toBe(false)
    expect(play(read(40, 400)).hidden).toBe(false)
  })

  it("starts counting again when the direction flips", () => {
    const state = play([...read(4, 404), ...read(-2, 402), ...read(4, 406)])
    expect(state.hidden).toBe(false)
  })

  it("shows on reset, as after changing page", () => {
    const hidden = play(read(40, 440))
    expect(play([{ type: "reset", top: 0 }], hidden)).toEqual(initialScrollIntent(0))
  })
})
