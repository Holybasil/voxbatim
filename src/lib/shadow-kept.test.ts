import { describe, expect, it, vi } from "vitest"

import { createShadowKept, litShown } from "./shadow-kept"

const take = (url: string, lit = [true, false]) => ({ id: url, url, lit, hints: lit.map(() => null), words: {} })
const hint = { parts: [], phonetic: false, message: "", say: null }
const right = { verdict: "right", hint } as const
const other = { verdict: "other", hint } as const

describe("createShadowKept", () => {
  it("keeps the last take of each line until the page goes", () => {
    const kept = createShadowKept()
    expect(kept.keep("ep", "One.", take("blob:1"))).toEqual([])
    expect(kept.keep("ep", "Two.", take("blob:2"))).toEqual([])
    expect(kept.get("ep", "One.")?.url).toBe("blob:1")
    expect(kept.get("ep", "Two.")?.url).toBe("blob:2")
    expect(kept.get("other", "One.")).toBeNull()
  })

  it("a new take of the same line replaces it and hands back the old recording to release", () => {
    const kept = createShadowKept()
    kept.keep("ep", "One.", take("blob:1"))
    expect(kept.keep("ep", "One.", take("blob:3"))).toEqual(["blob:1"])
    expect(kept.get("ep", "One.")?.url).toBe("blob:3")
  })

  it("a failed take replaces nothing: the line keeps its last result, and the failed take is not held for the ear", () => {
    const kept = createShadowKept()
    kept.keep("ep", "One.", take("blob:1"))
    expect(kept.holdsFailed("ep", "One.")).toBe(false)
    expect(kept.get("ep", "One.")?.url).toBe("blob:1")
    expect(kept.holdsFailed("ep", "Two.")).toBe(true)
  })

  it("the same line and its object stay the same between reads", () => {
    const kept = createShadowKept()
    kept.keep("ep", "One.", take("blob:1"))
    expect(kept.get("ep", "One.")).toBe(kept.get("ep", "One."))
  })

  it("clearing hands back every recording", () => {
    const kept = createShadowKept()
    kept.keep("ep", "One.", take("blob:1"))
    kept.keep("ep", "Two.", take("blob:2"))
    expect(kept.clear().sort()).toEqual(["blob:1", "blob:2"])
    expect(kept.get("ep", "One.")).toBeNull()
  })

  it("tells its readers when something changes", () => {
    const kept = createShadowKept()
    const heard = vi.fn()
    const stop = kept.subscribe(heard)
    kept.keep("ep", "One.", take("blob:1"))
    kept.clear()
    stop()
    kept.keep("ep", "One.", take("blob:2"))
    expect(heard).toHaveBeenCalledTimes(2)
  })

  it("keeps the last single-word take of each word on the line's take", () => {
    const kept = createShadowKept()
    kept.keep("ep", "One two.", take("blob:1"))
    expect(kept.keepWord("ep", "One two.", "blob:1", 1, { verdict: other, url: "blob:w1" })).toEqual([])
    expect(kept.keepWord("ep", "One two.", "blob:1", 1, { verdict: right, url: "blob:w2" })).toEqual(["blob:w1"])
    expect(kept.get("ep", "One two.")?.words).toEqual({ 1: { verdict: right, url: "blob:w2" } })
    expect(kept.get("ep", "One two.")?.url).toBe("blob:1")
  })

  it("a single-word take that comes back after the line was read again is dropped, and its recording handed back", () => {
    const kept = createShadowKept()
    kept.keep("ep", "One two.", take("blob:1"))
    kept.keep("ep", "One two.", take("blob:2"))
    expect(kept.keepWord("ep", "One two.", "blob:1", 1, { verdict: right, url: "blob:w1" })).toEqual(["blob:w1"])
    expect(kept.get("ep", "One two.")?.words).toEqual({})
    expect(kept.keepWord("ep", "Never read.", "x", 0, { verdict: right, url: "blob:w2" })).toEqual(["blob:w2"])
  })

  it("reading the line again clears its single-word takes and hands back their recordings", () => {
    const kept = createShadowKept()
    kept.keep("ep", "One two.", take("blob:1"))
    kept.keepWord("ep", "One two.", "blob:1", 1, { verdict: right, url: "blob:w1" })
    expect(kept.keep("ep", "One two.", take("blob:2")).sort()).toEqual(["blob:1", "blob:w1"])
    expect(kept.get("ep", "One two.")?.words).toEqual({})
  })

  it("clearing hands back the single-word recordings too", () => {
    const kept = createShadowKept()
    kept.keep("ep", "One two.", take("blob:1"))
    kept.keepWord("ep", "One two.", "blob:1", 1, { verdict: right, url: "blob:w1" })
    expect(kept.clear().sort()).toEqual(["blob:1", "blob:w1"])
  })

  it("a single-word take tells its readers, with a new object for the line", () => {
    const kept = createShadowKept()
    kept.keep("ep", "One two.", take("blob:1"))
    const before = kept.get("ep", "One two.")
    const heard = vi.fn()
    kept.subscribe(heard)
    kept.keepWord("ep", "One two.", "blob:1", 1, { verdict: right, url: "blob:w1" })
    expect(heard).toHaveBeenCalledTimes(1)
    expect(kept.get("ep", "One two.")).not.toBe(before)
  })
})

describe("litShown", () => {
  const lit = [true, false, false]
  const words = { 1: { verdict: right, url: "w" }, 2: { verdict: other, url: "w" } }

  it("a word read right on its own lights", () => {
    expect(litShown(lit, words, null)).toEqual([true, true, false])
  })

  it("the word whose bubble is still open stays dark until it closes", () => {
    expect(litShown(lit, words, 1)).toEqual([true, false, false])
  })

  it("nothing read yet shows nothing", () => {
    expect(litShown(null, {}, null)).toBeNull()
  })
})
