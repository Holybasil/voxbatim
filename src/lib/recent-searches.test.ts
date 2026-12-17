import { afterEach, describe, expect, it, vi } from "vitest"

import {
  RECENT_LIMIT,
  type Recent,
  addRecent,
  parseRecents,
  recentKey,
  removeSentence,
  visibleRecents,
} from "./recent-searches"

const sentence = (text: string, n = 0): Recent => ({ kind: "sentence", slug: "ep-a", text, n, t: 4, zh: null })
const episode: Recent = { kind: "episode", slug: "ep-a" }
const channel: Recent = { kind: "channel", channelSlug: "show" }
const expression: Recent = { kind: "expression", unitId: "u1", sub: "alice" }

describe("addRecent", () => {
  it("puts the newest first", () => {
    expect(addRecent([episode], channel)).toEqual([channel, episode])
  })

  it("moves an item picked again to the top instead of repeating it", () => {
    expect(addRecent([channel, episode, sentence("Hi.")], { kind: "episode", slug: "ep-a" })).toEqual([
      episode,
      channel,
      sentence("Hi."),
    ])
  })

  it("tells repeats of one sentence apart by occurrence", () => {
    expect(addRecent([sentence("Yeah.", 0)], sentence("Yeah.", 1))).toHaveLength(2)
  })

  it("keeps at most ten", () => {
    let list: Recent[] = []
    for (let index = 0; index < 12; index++) list = addRecent(list, sentence(`Line ${index}.`))
    expect(list).toHaveLength(RECENT_LIMIT)
    expect(list[0]).toEqual(sentence("Line 11."))
  })
})

describe("removeSentence", () => {
  it("removes only that occurrence in that episode", () => {
    const list = [sentence("Yeah.", 0), sentence("Yeah.", 1), episode]
    expect(removeSentence(list, "ep-a", "Yeah.", 1)).toEqual([sentence("Yeah.", 0), episode])
  })
})

describe("parseRecents", () => {
  it("keeps the valid items and drops the malformed ones", () => {
    const raw = [
      sentence("Hi."),
      { kind: "sentence", slug: "ep-a", text: "x", n: -1, t: 0, zh: null },
      { kind: "episode" },
      episode,
      { kind: "expression", unitId: "u1" },
      expression,
      { kind: "nope" },
      null,
      channel,
    ]
    expect(parseRecents(raw)).toEqual([sentence("Hi."), episode, expression, channel])
  })

  it("reads anything that is not a list as empty", () => {
    expect(parseRecents({ kind: "episode", slug: "a" })).toEqual([])
    expect(parseRecents(null)).toEqual([])
  })

  it("drops duplicates and anything past ten", () => {
    const many = Array.from({ length: 14 }, (_, index) => sentence(`Line ${index}.`))
    expect(parseRecents([episode, episode, ...many])).toHaveLength(RECENT_LIMIT)
  })
})

describe("visibleRecents", () => {
  const context = {
    slugs: new Set(["ep-a"]),
    channels: new Set(["show"]),
    sub: "alice" as string | null,
    units: { reach: "ok" as const, ids: new Set(["u1"]) },
  }

  it("shows everything that still exists for the same account", () => {
    expect(visibleRecents([sentence("Hi."), episode, channel, expression], context)).toHaveLength(4)
  })

  it("hides episodes and sentences no longer in the list, and channels that are gone", () => {
    expect(
      visibleRecents([sentence("Hi."), episode, channel], { ...context, slugs: new Set(), channels: new Set() }),
    ).toEqual([])
  })

  it("shows a saved expression only to the account that picked it, while it is still saved", () => {
    expect(visibleRecents([expression], { ...context, sub: "bob" })).toEqual([])
    expect(visibleRecents([expression], { ...context, sub: null })).toEqual([])
    expect(visibleRecents([expression], { ...context, units: { reach: null, ids: new Set() } })).toEqual([])
    expect(visibleRecents([expression], { ...context, units: { reach: "ok", ids: new Set() } })).toEqual([])
  })

  it("keys each kind apart", () => {
    expect(new Set([sentence("Hi."), episode, channel, expression].map(recentKey)).size).toBe(4)
  })
})

describe("clearRecents", () => {
  const STORAGE_KEY = "voxbatim:recent-searches"

  const freshStore = async (localStorage: Partial<Storage>) => {
    vi.resetModules()
    vi.stubGlobal("window", { localStorage })
    return import("./recent-searches")
  }

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it("empties the list and what is stored", async () => {
    const items = new Map([[STORAGE_KEY, JSON.stringify([episode, channel])]])
    const store = await freshStore({
      getItem: key => items.get(key) ?? null,
      setItem: (key, value) => void items.set(key, value),
    })
    store.loadRecents()
    expect(store.useRecentSearches.getState().items).toEqual([episode, channel])

    store.clearRecents()

    expect(store.useRecentSearches.getState().items).toEqual([])
    expect(items.get(STORAGE_KEY)).toBe("[]")
  })

  it("never throws when storage refuses every access", async () => {
    const refuse = () => {
      throw new Error("SecurityError")
    }
    const store = await freshStore({ getItem: refuse, setItem: refuse })

    expect(() => store.loadRecents()).not.toThrow()
    expect(() => store.clearRecents()).not.toThrow()
    expect(store.useRecentSearches.getState().items).toEqual([])
  })
})
