import { describe, expect, it } from "vitest"

import { ITEMS_AROUND, MAX_LIST_KEYS, listViewOf, windowAround } from "./mentor-list-view"

const VIEWPORT = { top: 0, bottom: 800, left: 0, right: 1000 }

const rows = (count: number, height = 100, offset = 0) =>
  Array.from({ length: count }, (_, at) => ({
    key: `ep-${at}`,
    box: { top: offset + at * height, bottom: offset + (at + 1) * height, left: 0, right: 1000 },
  }))

const list = (items: ReturnType<typeof rows>, extra: Record<string, string | undefined> = {}) => ({
  name: "episodes",
  state: undefined,
  show: "unfinished",
  channel: undefined,
  episode: undefined,
  listBox: { top: items[0]?.box.top ?? 0, bottom: items.at(-1)?.box.bottom ?? 0, left: 0, right: 1000 },
  viewport: VIEWPORT,
  items,
  ...extra,
})

describe("windowAround", () => {
  it("takes three either side of what is visible", () => {
    const visible = Array.from({ length: 20 }, (_, at) => at >= 8 && at <= 11)
    expect(windowAround(visible)).toEqual({ from: 8 - ITEMS_AROUND, to: 11 + ITEMS_AROUND })
  })

  it("stops at the start and the end of the list", () => {
    expect(windowAround([true, true, false, false, false, false])).toEqual({ from: 0, to: 4 })
    expect(windowAround([false, false, false, false, true])).toEqual({ from: 1, to: 4 })
  })

  it("gives nothing when nothing is visible", () => {
    expect(windowAround([false, false, false])).toBeNull()
    expect(windowAround([])).toBeNull()
  })

  it("never takes more than the cap", () => {
    const visible = Array.from({ length: 100 }, () => true)
    expect(windowAround(visible)).toEqual({ from: 0, to: MAX_LIST_KEYS - 1 })
  })
})

describe("listViewOf", () => {
  it("reads the rows on screen and three either side, scrolled to the middle", () => {
    const reading = listViewOf(list(rows(40, 100, -1500)))
    expect(reading).toEqual({
      name: "episodes",
      show: "unfinished",
      channelSlug: null,
      episodeSlug: null,
      view: {
        state: "shown",
        keys: Array.from({ length: 14 }, (_, at) => `ep-${at + 12}`),
        from: 12,
        total: 40,
      },
    })
  })

  it("counts a row cut by the edge of the screen as on it", () => {
    const reading = listViewOf(list(rows(10, 100, -50)))
    expect(reading?.view.keys[0]).toBe("ep-0")
    expect(reading?.view.keys.at(-1)).toBe("ep-9")
  })

  it("leaves out what its own scroller has clipped sideways", () => {
    const items = Array.from({ length: 12 }, (_, at) => ({
      key: `c-${at}`,
      box: { top: 0, bottom: 200, left: at * 200, right: (at + 1) * 200 },
    }))
    const reading = listViewOf({
      ...list(items),
      name: "channels",
      listBox: { top: 0, bottom: 200, left: 0, right: 600 },
    })
    expect(reading?.view).toEqual({
      state: "shown",
      keys: ["c-0", "c-1", "c-2", "c-3", "c-4", "c-5"],
      from: 0,
      total: 12,
    })
  })

  it("reads a list still loading as loading, with no rows", () => {
    expect(listViewOf(list([], { state: "loading", show: "finished" }))).toEqual({
      name: "episodes",
      show: "finished",
      channelSlug: null,
      episodeSlug: null,
      view: { state: "loading", keys: [], from: 0, total: 0 },
    })
  })

  it("reads an empty list as shown and empty", () => {
    expect(listViewOf(list([]))?.view).toEqual({ state: "shown", keys: [], from: 0, total: 0 })
  })

  it("keeps the list's total when none of it is on screen", () => {
    expect(listViewOf(list(rows(5, 100, 2000)))?.view).toEqual({ state: "shown", keys: [], from: 0, total: 5 })
  })

  it("names the channel of a channel page", () => {
    expect(listViewOf({ ...list(rows(2)), name: "channel", show: undefined, channel: "lenny" })).toMatchObject({
      name: "channel",
      show: null,
      channelSlug: "lenny",
    })
  })

  it("names the episode of an episode's notes page", () => {
    expect(
      listViewOf({ ...list(rows(2)), name: "episode-notes", show: undefined, episode: "derek-briggs" }),
    ).toMatchObject({ name: "episode-notes", channelSlug: null, episodeSlug: "derek-briggs" })
  })

  it("reads nothing from a list it does not know", () => {
    expect(listViewOf({ ...list(rows(2)), name: "shelf" })).toBeNull()
    expect(listViewOf({ ...list(rows(2)), name: undefined })).toBeNull()
  })
})
