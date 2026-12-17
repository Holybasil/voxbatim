import { describe, expect, it } from "vitest"

import {
  type RoomEvent,
  type RoomState,
  idleRoom,
  keyboardHeight,
  revealShift,
  roomHeight,
  stepRoom,
} from "./keyboard-room"

const LAYOUT = 748

const run = (events: RoomEvent[], from: RoomState = idleRoom) => {
  let state = from
  const restores: number[] = []
  for (const event of events) {
    const next = stepRoom(state, event)
    state = next.state
    if (next.restoreTo !== null) restores.push(next.restoreTo)
  }
  return { state, restores, height: roomHeight(state, LAYOUT) }
}

describe("keyboardHeight", () => {
  it("is the layout height minus the visual viewport, however far the page was panned", () => {
    expect(keyboardHeight(748, 320, 1)).toBe(428)
  })

  it("is 0 below the no-keyboard threshold and while zoomed", () => {
    expect(keyboardHeight(748, 700, 1)).toBe(0)
    expect(keyboardHeight(748, 320, 1.5)).toBe(0)
  })
})

describe("stepRoom", () => {
  it("leaves no room while nothing is focused", () => {
    expect(run([]).height).toBe(0)
  })

  it("opens a provisional room of 65% of the layout on the first focus", () => {
    expect(run([{ type: "focusIn", top: 200 }]).height).toBe(Math.round(LAYOUT * 0.65))
  })

  it("uses the keyboard's own height once read", () => {
    expect(
      run([
        { type: "focusIn", top: 200 },
        { type: "keyboard", height: 428, top: 300 },
      ]).height,
    ).toBe(428)
  })

  it("starts the next segment with the keyboard height read earlier", () => {
    const first = run([
      { type: "focusIn", top: 0 },
      { type: "keyboard", height: 428, top: 0 },
      { type: "keyboard", height: 0, top: 0 },
    ])
    expect(run([{ type: "focusIn", top: 0 }], first.state).height).toBe(428)
  })

  it("collapses the provisional room when no keyboard arrives, and grows it back when one does", () => {
    const expired = run([{ type: "focusIn", top: 0 }, { type: "expire" }])
    expect(expired.height).toBe(0)
    expect(run([{ type: "keyboard", height: 428, top: 0 }], expired.state).height).toBe(428)
  })

  it("keeps the room through blur until the keyboard drops, so a button pressed beside the field still gets its click", () => {
    const blurred = run([
      { type: "focusIn", top: 120 },
      { type: "keyboard", height: 428, top: 300 },
      { type: "focusOut", inside: false },
    ])
    expect(blurred.height).toBe(428)
    expect(blurred.restores).toEqual([])
    const dropped = run([{ type: "keyboard", height: 0, top: 300 }], blurred.state)
    expect(dropped.height).toBe(0)
    expect(dropped.restores).toEqual([120])
  })

  it("restores the position from before the first focus when the keyboard drops without a manual scroll", () => {
    const { restores, height } = run([
      { type: "focusIn", top: 120 },
      { type: "keyboard", height: 428, top: 400 },
      { type: "keyboard", height: 0, top: 400 },
    ])
    expect(restores).toEqual([120])
    expect(height).toBe(0)
  })

  it("leaves the position alone when the reader scrolled during the segment", () => {
    const { restores } = run([
      { type: "focusIn", top: 120 },
      { type: "keyboard", height: 428, top: 400 },
      { type: "userScroll" },
      { type: "keyboard", height: 0, top: 500 },
    ])
    expect(restores).toEqual([])
  })

  it("treats moving between fields in the same container as one segment", () => {
    const { restores, height } = run([
      { type: "focusIn", top: 120 },
      { type: "keyboard", height: 428, top: 300 },
      { type: "focusOut", inside: true },
      { type: "focusIn", top: 340 },
      { type: "keyboard", height: 428, top: 340 },
      { type: "keyboard", height: 0, top: 340 },
    ])
    expect(height).toBe(0)
    expect(restores).toEqual([120])
  })

  it("ignores a keyboard reading of 0 before any keyboard was seen", () => {
    const { restores, height } = run([
      { type: "focusIn", top: 120 },
      { type: "keyboard", height: 0, top: 120 },
    ])
    expect(restores).toEqual([])
    expect(height).toBe(Math.round(LAYOUT * 0.65))
  })

  it("ends a segment that never saw a keyboard once focus has left and the provisional room is gone", () => {
    const left = run([
      { type: "focusIn", top: 50 },
      { type: "focusOut", inside: false },
    ])
    expect(left.height).toBe(Math.round(LAYOUT * 0.65))
    const ended = run([{ type: "expire" }], left.state)
    expect(ended.state.segment).toBeNull()
    expect(ended.restores).toEqual([50])
    const blurredLater = run([{ type: "focusIn", top: 50 }, { type: "expire" }, { type: "focusOut", inside: false }])
    expect(blurredLater.state.segment).toBeNull()
    expect(blurredLater.restores).toEqual([50])
  })

  it("starts a segment when the keyboard returns to a field that kept focus after the keyboard's own dismiss key", () => {
    const dismissed = run([
      { type: "focusIn", top: 0 },
      { type: "keyboard", height: 428, top: 200 },
      { type: "keyboard", height: 0, top: 200 },
    ])
    const again = run(
      [
        { type: "press", top: 30 },
        { type: "keyboard", height: 428, top: 260, focusInside: true },
      ],
      dismissed.state,
    )
    expect(again.height).toBe(428)
    const dropped = run([{ type: "keyboard", height: 0, top: 260 }], again.state)
    expect(dropped.restores).toEqual([30])
  })

  it("starts from the position at the touch that led to the focus, not from where the focus scrolled to", () => {
    const { restores } = run([
      { type: "press", top: 40 },
      { type: "focusIn", top: 90 },
      { type: "keyboard", height: 428, top: 300 },
      { type: "keyboard", height: 0, top: 300 },
    ])
    expect(restores).toEqual([40])
  })

  it("forgets a touch that turned into a drag", () => {
    const { restores } = run([
      { type: "press", top: 40 },
      { type: "userScroll" },
      { type: "focusIn", top: 90 },
      { type: "keyboard", height: 428, top: 300 },
      { type: "keyboard", height: 0, top: 300 },
    ])
    expect(restores).toEqual([90])
  })

  it("gives the page room, without a segment, while a field beside it holds the keyboard", () => {
    const beside = run([{ type: "keyboard", height: 428, top: 0, focusInside: false }])
    expect(beside.state.segment).toBeNull()
    expect(beside.height).toBe(428)
    const dropped = run([{ type: "keyboard", height: 0, top: 300 }], beside.state)
    expect(dropped.height).toBe(0)
    expect(dropped.restores).toEqual([])
  })

  it("takes over with a segment when a field in the page is focused while the keyboard is beside it", () => {
    const beside = run([{ type: "keyboard", height: 428, top: 0, focusInside: false }])
    const inside = run(
      [
        { type: "focusIn", top: 80 },
        { type: "keyboard", height: 0, top: 200 },
      ],
      beside.state,
    )
    expect(inside.restores).toEqual([80])
    expect(inside.height).toBe(0)
  })
})

describe("revealShift", () => {
  const visible = { top: 96, bottom: 320 }

  it("does not scroll a field already clear of the keyboard", () => {
    expect(revealShift({ top: 150, bottom: 222 }, visible)).toBe(0)
  })

  it("scrolls a covered field up until its bottom sits a gap above the keyboard", () => {
    expect(revealShift({ top: 260, bottom: 332 }, visible)).toBe(332 - (320 - 16))
  })

  it("never scrolls the field's top under the top bars", () => {
    expect(revealShift({ top: 200, bottom: 500 }, visible)).toBe(200 - (96 + 16))
  })

  it("does not scroll back down a field that already sits under the top bars", () => {
    expect(revealShift({ top: 40, bottom: 400 }, visible)).toBe(0)
  })
})
