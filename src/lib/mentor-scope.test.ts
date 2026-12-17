import { afterEach, describe, expect, it, vi } from "vitest"

import { greeting, historySince, parsePlace, placeOf, routeOf, scopeOf, scopeSessionId } from "./mentor-scope"

const DAY = "2026-11-30"
const CARD = { lemmaKey: "rule of thumb", senseNo: 1, day: DAY }

describe("routeOf", () => {
  it("names every page the panel opens on", () => {
    expect(routeOf("/")).toEqual({ kind: "home" })
    expect(routeOf("/episodes")).toEqual({ kind: "episodes" })
    expect(routeOf("/channels/")).toEqual({ kind: "channels" })
    expect(routeOf("/channels/lenny")).toEqual({ kind: "channel", channelSlug: "lenny" })
    expect(routeOf("/channels/think-fast%2Dtalk")).toEqual({ kind: "channel", channelSlug: "think-fast-talk" })
    expect(routeOf("/channels/..%2Fetc")).toEqual({ kind: "channels" })
    expect(routeOf("/notes")).toEqual({ kind: "notes" })
    expect(routeOf("/notes/derek-briggs/")).toEqual({ kind: "episode-notes", slug: "derek-briggs" })
    expect(routeOf("/notes/..%2Fetc")).toEqual({ kind: "notes" })
    expect(routeOf("/review")).toEqual({ kind: "review" })
    expect(routeOf("/podcasts/derek-briggs")).toEqual({ kind: "episode", slug: "derek-briggs" })
  })

  it("reads a Records day or week from every tab, and with no tab", () => {
    for (const tab of ["summary", "saved", "reviewed"]) {
      expect(routeOf(`/records/2026-11-29/${tab}`)).toEqual({
        kind: "records",
        target: { kind: "day", day: "2026-11-29" },
        tab,
      })
    }
    expect(routeOf("/records/week/2026-11-16/saved/")).toEqual({
      kind: "records",
      target: { kind: "week", start: "2026-11-16" },
      tab: "saved",
    })
    expect(routeOf("/records/2026-11-29")).toEqual({
      kind: "records",
      target: { kind: "day", day: "2026-11-29" },
      tab: null,
    })
  })

  it("has no route for anything else", () => {
    expect(routeOf("/no-such-page")).toBeNull()
    expect(routeOf("/records")).toBeNull()
    expect(routeOf("/records/yesterday/summary")).toBeNull()
    expect(routeOf("/records/2026-11-29/other")).toBeNull()
    expect(routeOf("/podcasts/a/b")).toBeNull()
    expect(routeOf("/podcasts/..%2Fetc")).toBeNull()
  })
})

describe("scopeOf", () => {
  it("gives each episode its own conversation, whether or not its line has arrived", () => {
    const a = placeOf("/podcasts/a", null, DAY)
    expect(scopeOf(a)).toBe("episode:a")
    expect(scopeOf(placeOf("/podcasts/b", null, DAY))).not.toBe(scopeOf(a))
  })

  it("gives each review card its own conversation for the day, and the page one when no card shows", () => {
    expect(scopeOf(placeOf("/review", CARD, DAY))).toBe("review:rule of thumb:1:2026-11-30")
    expect(scopeOf(placeOf("/review", { ...CARD, senseNo: 2 }, DAY))).not.toBe(scopeOf(placeOf("/review", CARD, DAY)))
    expect(scopeOf(placeOf("/review", { ...CARD, day: "2026-12-01" }, DAY))).not.toBe(
      scopeOf(placeOf("/review", CARD, DAY)),
    )
  })

  it("gives the review page with no card one conversation per review day", () => {
    expect(scopeOf(placeOf("/review", null, DAY))).toBe("review:2026-11-30")
    expect(scopeOf(placeOf("/review", null, "2026-12-01"))).toBe("review:2026-12-01")
    expect(scopeOf(placeOf("/review", null, "2026-12-01"))).not.toBe(scopeOf(placeOf("/review", null, DAY)))
    expect(scopeOf(placeOf("/review", null, DAY))).not.toBe(scopeOf(placeOf("/review", CARD, DAY)))
  })

  it("keeps the same card's repeat in the same conversation", () => {
    expect(scopeOf(placeOf("/review", { ...CARD }, DAY))).toBe(scopeOf(placeOf("/review", CARD, DAY)))
  })

  it("shares one conversation across a Records day's tabs, and splits days and weeks", () => {
    const summary = scopeOf(placeOf("/records/2026-11-29/summary", null, DAY))
    expect(summary).toBe("records:day:2026-11-29")
    expect(scopeOf(placeOf("/records/2026-11-29/reviewed", null, DAY))).toBe(summary)
    expect(scopeOf(placeOf("/records/2026-11-28/summary", null, DAY))).not.toBe(summary)
    expect(scopeOf(placeOf("/records/week/2026-11-23/summary", null, DAY))).toBe("records:week:2026-11-23")
  })

  it("shares one conversation among the channel pages, and sends unknown pages home", () => {
    expect(scopeOf(placeOf("/channels", null, DAY))).toBe("channels")
    expect(scopeOf(placeOf("/channels/lenny", null, DAY))).toBe("channels")
    expect(scopeOf(placeOf("/channels/other", null, DAY))).toBe("channels")
    expect(scopeOf(placeOf("/notes", null, DAY))).toBe("notes")
    expect(scopeOf(placeOf("/notes/derek-briggs", null, DAY))).toBe("notes")
    expect(scopeOf(placeOf("/episodes", null, DAY))).toBe("episodes")
    expect(scopeOf(placeOf("/", null, DAY))).toBe("home")
    expect(scopeOf(placeOf("/no-such-page", null, DAY))).toBe("home")
    expect(scopeOf(placeOf("/records", null, DAY))).toBe("home")
  })

  it("ignores a review card off the review page", () => {
    expect(scopeOf(placeOf("/podcasts/a", CARD, DAY))).toBe("episode:a")
  })

  describe("with no review day published", () => {
    afterEach(() => {
      vi.useRealTimers()
    })

    it("takes today's local day, never a conversation without a day", () => {
      vi.useFakeTimers()
      vi.setSystemTime(new Date(2026, 11, 5, 23, 30))
      expect(placeOf("/review", null, null)).toEqual({ kind: "review", day: "2026-12-05", card: null })
      expect(scopeOf(placeOf("/review", null, null))).toBe("review:2026-12-05")
      expect(scopeOf(placeOf("/review", CARD, null))).toBe("review:rule of thumb:1:2026-11-30")
      expect(scopeOf(placeOf("/podcasts/a", null, null))).toBe("episode:a")
    })
  })
})

describe("parsePlace", () => {
  it("keeps a place it can trust, as the client built it", () => {
    for (const place of [
      placeOf("/podcasts/a", null, DAY),
      placeOf("/review", CARD, DAY),
      placeOf("/review", null, DAY),
      placeOf("/records/2026-11-29/summary", null, DAY),
      placeOf("/records/week/2026-11-23/summary", null, DAY),
      placeOf("/channels/x", null, DAY),
      placeOf("/notes", null, DAY),
      placeOf("/", null, DAY),
    ]) {
      expect(parsePlace(JSON.parse(JSON.stringify(place)))).toEqual(place)
    }
  })

  it("refuses a place it cannot trust", () => {
    expect(parsePlace(null)).toBeNull()
    expect(parsePlace({ kind: "settings" })).toBeNull()
    expect(parsePlace({ kind: "episode", slug: "../x" })).toBeNull()
    expect(parsePlace({ kind: "review", day: DAY, card: { ...CARD, lemmaKey: "a:b" } })).toBeNull()
    expect(parsePlace({ kind: "review", day: DAY, card: { ...CARD, senseNo: 1.5 } })).toBeNull()
    expect(parsePlace({ kind: "review", day: DAY, card: { ...CARD, day: "today" } })).toBeNull()
    expect(parsePlace({ kind: "review", card: null })).toBeNull()
    expect(parsePlace({ kind: "review", day: "today", card: null })).toBeNull()
    expect(parsePlace({ kind: "review", day: "2026-12-01", card: CARD })).toBeNull()
    expect(parsePlace({ kind: "records", target: { kind: "day", day: "2026-11-29'" } })).toBeNull()
    expect(parsePlace({ kind: "records", target: { kind: "month", start: "2026-11-01" } })).toBeNull()
  })
})

describe("scopeSessionId and historySince", () => {
  it("keeps each scope's conversation in its own session row", () => {
    expect(scopeSessionId("sub-1", "episode:a")).toBe("main-sub-1:episode:a")
  })

  it("reaches back to the start of yesterday, for the panel and the mentor alike", () => {
    expect(historySince(new Date("2026-11-29T16:00:00.000Z")).toISOString()).toBe("2026-11-28T16:00:00.000Z")
  })
})

describe("greeting", () => {
  it("greets the reader by their first name", () => {
    expect(greeting("Basil Park")).toBe("Hi, Basil")
    expect(greeting("  Basil  ")).toBe("Hi, Basil")
  })

  it("says Hi alone when the account has no name", () => {
    expect(greeting("")).toBe("Hi")
    expect(greeting("   ")).toBe("Hi")
  })
})
