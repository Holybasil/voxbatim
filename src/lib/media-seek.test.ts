import { describe, expect, it } from "vitest"

import { DECODE_RELOAD_WINDOW_MS, canSeekNow, reloadsOnError, transportSpins } from "./media-seek"

describe("canSeekNow", () => {
  it("holds the seek while paused before this load has had any data", () => {
    expect(canSeekNow({ paused: true, hadData: false })).toBe(false)
  })

  it("seeks at once while playing, data or not", () => {
    expect(canSeekNow({ paused: false, hadData: false })).toBe(true)
    expect(canSeekNow({ paused: false, hadData: true })).toBe(true)
  })

  it("seeks at once while paused once this load has had data", () => {
    expect(canSeekNow({ paused: true, hadData: true })).toBe(true)
  })
})

describe("transportSpins", () => {
  it("never spins while paused, whatever has loaded", () => {
    for (const readyState of [0, 1, 2, 3, 4]) {
      expect(transportSpins({ paused: true, readyState, waiting: false })).toBe(false)
      expect(transportSpins({ paused: true, readyState, waiting: true })).toBe(false)
    }
  })

  it("spins after play until there is enough to play", () => {
    expect(transportSpins({ paused: false, readyState: 0, waiting: false })).toBe(true)
    expect(transportSpins({ paused: false, readyState: 1, waiting: false })).toBe(true)
    expect(transportSpins({ paused: false, readyState: 2, waiting: false })).toBe(true)
    expect(transportSpins({ paused: false, readyState: 3, waiting: false })).toBe(false)
    expect(transportSpins({ paused: false, readyState: 4, waiting: false })).toBe(false)
  })

  it("spins while playback stalls even with data buffered", () => {
    expect(transportSpins({ paused: false, readyState: 4, waiting: true })).toBe(true)
  })
})

describe("reloadsOnError", () => {
  const now = 1_000_000

  it("reloads on a decode error when none was reloaded before", () => {
    expect(reloadsOnError({ code: 3, now, lastReloadAt: null })).toBe(true)
  })

  it("shows a second decode error inside the window instead of reloading again", () => {
    expect(reloadsOnError({ code: 3, now, lastReloadAt: now - DECODE_RELOAD_WINDOW_MS + 1 })).toBe(false)
  })

  it("reloads again once the window has passed", () => {
    expect(reloadsOnError({ code: 3, now, lastReloadAt: now - DECODE_RELOAD_WINDOW_MS })).toBe(true)
  })

  it("never reloads on any other error", () => {
    for (const code of [undefined, 0, 1, 2, 4]) expect(reloadsOnError({ code, now, lastReloadAt: null })).toBe(false)
  })
})
