import { describe, expect, it } from "vitest"

import {
  type EpisodeListEntry,
  byAddedDesc,
  formatListDate,
  groupByChannel,
  halfHeard,
  homeShelves,
  toListEntry,
} from "./channels"
import { type EpisodeProgress, MIN_RESUME_SECONDS } from "./episode-progress"

const entry = (over: Partial<EpisodeListEntry> = {}): EpisodeListEntry => ({
  id: 1,
  slug: "an-episode",
  name: "An episode",
  imageURL: "/podcast-folder/an-episode/index.jpg",
  date: "5/14/2026",
  publisher: "A Show",
  channelSlug: "a-show",
  ...over,
})

const progress = (over: Partial<EpisodeProgress> = {}): EpisodeProgress => ({
  slug: "an-episode",
  positionSeconds: 300,
  durationSeconds: 1800,
  updatedAt: "2026-08-01T00:00:00.000Z",
  ...over,
})

describe("groupByChannel", () => {
  it("puts every episode of a channel in one group", () => {
    const channels = groupByChannel([
      entry({ slug: "one" }),
      entry({ slug: "two" }),
      entry({ slug: "three", publisher: "Other", channelSlug: "other" }),
    ])
    expect(channels).toHaveLength(2)
    expect(channels.find(c => c.channelSlug === "a-show")!.episodes).toHaveLength(2)
  })

  it("orders each channel most recently added first", () => {
    const channels = groupByChannel([entry({ slug: "first", id: 1 }), entry({ slug: "second", id: 2 })])
    expect(channels[0].episodes.map(e => e.slug)).toEqual(["second", "first"])
  })

  it("sorts by when it was added, not when it was published", () => {
    /*
     * The two anchors disagree on the shipped data and this pins which one wins. A back-catalogue
     * episode ingested today belongs at the top of "what did I add last" even though it is older.
     */
    const channels = groupByChannel([
      entry({ slug: "published-later", id: 1, date: "1/1/2026" }),
      entry({ slug: "added-later", id: 2, date: "1/1/2020" }),
    ])
    expect(channels[0].episodes.map(e => e.slug)).toEqual(["added-later", "published-later"])
  })

  it("orders channels by their most recently added episode", () => {
    const channels = groupByChannel([
      entry({ slug: "stale", id: 1, channelSlug: "stale-show", publisher: "Stale" }),
      entry({ slug: "fresh", id: 2, channelSlug: "fresh-show", publisher: "Fresh" }),
    ])
    expect(channels.map(c => c.channelSlug)).toEqual(["fresh-show", "stale-show"])
  })

  it("uses the show's own artwork when it has been fetched", () => {
    /*
     * The point of the field. Borrowing an episode cover renders that week's illustration as the
     * channel — "Think Fast Talk Smart" showed a "Zoomed In" episode graphic. The other channels
     * looked right only because their episode art happens to be the show's.
     */
    const channels = groupByChannel([
      entry({ slug: "new", id: 2, imageURL: "/ep-new.jpg", channelImageURL: "/channel-art/a-show.jpg" }),
      entry({ slug: "old", id: 1, imageURL: "/ep-old.jpg", channelImageURL: "/channel-art/a-show.jpg" }),
    ])
    expect(channels[0].imageURL).toBe("/channel-art/a-show.jpg")
  })

  it("finds the show's artwork even when the newest episode predates it", () => {
    // A channel half-backfilled must not fall back just because the first entry is the old one.
    const channels = groupByChannel([
      entry({ slug: "new", id: 2, imageURL: "/ep-new.jpg" }),
      entry({ slug: "old", id: 1, imageURL: "/ep-old.jpg", channelImageURL: "/channel-art/a-show.jpg" }),
    ])
    expect(channels[0].imageURL).toBe("/channel-art/a-show.jpg")
  })

  it("borrows the most recently added episode's cover when there is no show artwork", () => {
    // Untreated rather than broken, the same way an episode with no index.zh.json is untranslated.
    const channels = groupByChannel([
      entry({ slug: "old", id: 1, imageURL: "/old.jpg" }),
      entry({ slug: "new", id: 2, imageURL: "/new.jpg" }),
    ])
    expect(channels[0].imageURL).toBe("/new.jpg")
  })

  it("sinks a row with no id instead of throwing", () => {
    // One row from before the field existed must not empty a channel.
    const channels = groupByChannel([entry({ slug: "idless", id: undefined }), entry({ slug: "fine", id: 1 })])
    expect(channels[0].episodes.map(e => e.slug)).toEqual(["fine", "idless"])
  })

  it("derives a key for a row that predates channelSlug", () => {
    const channels = groupByChannel([{ slug: "old", name: "Old", imageURL: "", publisher: "A Show" }])
    expect(channels[0].channelSlug).toBe("a-show")
  })

  it("returns nothing for an empty list rather than throwing", () => {
    expect(groupByChannel([])).toEqual([])
    expect(groupByChannel()).toEqual([])
  })
})

describe("byAddedDesc", () => {
  it("orders the whole list most recently added first", () => {
    const ordered = byAddedDesc([entry({ slug: "b", id: 2 }), entry({ slug: "c", id: 4 }), entry({ slug: "a", id: 1 })])
    expect(ordered.map(e => e.slug)).toEqual(["c", "b", "a"])
  })

  it("does not mutate its input", () => {
    const list = [entry({ slug: "a", id: 1 }), entry({ slug: "b", id: 2 })]
    byAddedDesc(list)
    expect(list.map(e => e.slug)).toEqual(["a", "b"])
  })

  it("returns nothing for an empty list rather than throwing", () => {
    expect(byAddedDesc([])).toEqual([])
    expect(byAddedDesc()).toEqual([])
  })
})

describe("homeShelves", () => {
  const five = [
    entry({ slug: "e5", id: 5 }),
    entry({ slug: "e4", id: 4 }),
    entry({ slug: "e3", id: 3 }),
    entry({ slug: "e2", id: 2 }),
    entry({ slug: "e1", id: 1 }),
  ]
  const slugs = (episodes: EpisodeListEntry[]) => episodes.map(e => e.slug)

  it("is the most recently added, with nothing continuing, when nothing is known about progress", () => {
    const { continuing, fresh } = homeShelves(five, [], 3)
    expect(slugs(continuing)).toEqual([])
    expect(slugs(fresh)).toEqual(["e5", "e4", "e3"])
  })

  it("keeps an episode played to the end but never marked in fresh, in its added position", () => {
    const { continuing, fresh } = homeShelves(five, [progress({ slug: "e4", positionSeconds: 1800 })], 3)
    expect(slugs(continuing)).toEqual([])
    expect(slugs(fresh)).toEqual(["e5", "e4", "e3"])
  })

  it("moves a part-listened episode to continuing and out of fresh", () => {
    const { continuing, fresh } = homeShelves(five, [progress({ slug: "e3", positionSeconds: 300 })], 3)
    expect(slugs(continuing)).toEqual(["e3"])
    expect(slugs(fresh)).toEqual(["e5", "e4", "e2"])
  })

  it("never puts one episode in both shelves", () => {
    const { continuing, fresh } = homeShelves(
      five,
      [progress({ slug: "e5", positionSeconds: 300 }), progress({ slug: "e2", positionSeconds: 600 })],
      5,
    )
    expect(continuing.filter(e => fresh.includes(e))).toEqual([])
    expect(slugs(continuing).length + slugs(fresh).length).toBe(5)
  })

  it("orders continuing by when each was last listened to", () => {
    const { continuing } = homeShelves(
      five,
      [
        progress({ slug: "e2", updatedAt: "2026-08-02T00:00:00.000Z" }),
        progress({ slug: "e4", updatedAt: "2026-08-03T00:00:00.000Z" }),
        progress({ slug: "e1", updatedAt: "not a date" }),
      ],
      5,
    )
    expect(slugs(continuing)).toEqual(["e4", "e2", "e1"])
  })

  it("finds a part-listened episode beyond the count", () => {
    const { continuing, fresh } = homeShelves(five, [progress({ slug: "e1", positionSeconds: 300 })], 2)
    expect(slugs(continuing)).toEqual(["e1"])
    expect(slugs(fresh)).toEqual(["e5", "e4"])
  })

  it("caps each shelf at the count", () => {
    const all = five.map(e => progress({ slug: e.slug, positionSeconds: 300 }))
    expect(homeShelves(five, all, 2).continuing).toHaveLength(2)
    expect(homeShelves(five, [], 20).fresh).toHaveLength(5)
  })

  it("counts an episode with a progress bar as continuing, however little was heard", () => {
    const { continuing, fresh } = homeShelves(five, [progress({ slug: "e2", positionSeconds: 87 })], 5)
    expect(slugs(continuing)).toEqual(["e2"])
    expect(slugs(fresh)).not.toContain("e2")
  })

  it("halfHeard takes the most recently heard episode from two minutes in, unfinished", () => {
    const e2 = progress({ slug: "e2", positionSeconds: 87, updatedAt: "2026-08-03T00:00:00.000Z" })
    const e3 = progress({ slug: "e3", positionSeconds: 120, updatedAt: "2026-08-01T00:00:00.000Z" })
    const e4 = progress({ slug: "e4", positionSeconds: 600, updatedAt: "2026-08-02T00:00:00.000Z" })
    expect(halfHeard(five, [e2, e3], [])?.slug).toBe("e3")
    expect(halfHeard(five, [e2, e3, e4], [])?.slug).toBe("e4")
    expect(halfHeard(five, [e2, e3, e4], [{ slug: "e4", finishedAt: "2026-08-02T01:00:00.000Z" }])?.slug).toBe("e3")
    expect(halfHeard(five, [e2], [])).toBeNull()
  })

  it("counts an episode as continuing from exactly the resume threshold", () => {
    const { continuing } = homeShelves(five, [progress({ slug: "e2", positionSeconds: MIN_RESUME_SECONDS })], 3)
    expect(slugs(continuing)).toEqual(["e2"])
  })

  it("puts an episode marked unplayed back among the new ones, in its added position", () => {
    const { continuing, fresh } = homeShelves(
      five,
      [progress({ slug: "e3", positionSeconds: 0 }), progress({ slug: "e2", positionSeconds: 300 })],
      5,
    )
    expect(slugs(continuing)).toEqual(["e2"])
    expect(slugs(fresh)).toEqual(["e5", "e4", "e3", "e1"])
  })

  it("does not count a tap below the resume threshold as listening", () => {
    const { continuing, fresh } = homeShelves(five, [progress({ slug: "e3", positionSeconds: 2 })], 2)
    expect(slugs(continuing)).toEqual([])
    expect(slugs(fresh)).toEqual(["e5", "e4"])
  })

  it("returns two empty shelves when every episode is marked finished", () => {
    const allDone = five.map(e => ({ slug: e.slug, finishedAt: "2026-09-09T12:00:00.000Z" }))
    expect(homeShelves(five, [], 5, allDone)).toEqual({ continuing: [], fresh: [] })
  })

  it("drops a finished episode from both shelves, with or without progress", () => {
    const { continuing, fresh } = homeShelves(five, [progress({ slug: "e5", positionSeconds: 300 })], 3, [
      { slug: "e5", finishedAt: "2026-09-09T12:00:00.000Z" },
      { slug: "e4", finishedAt: "2026-09-09T12:00:00.000Z" },
    ])
    expect(slugs(continuing)).toEqual([])
    expect(slugs(fresh)).toEqual(["e3", "e2", "e1"])
  })

  it("ignores progress for a slug that is not in the list", () => {
    const { continuing, fresh } = homeShelves(five, [progress({ slug: "gone", positionSeconds: 1800 })], 2)
    expect(slugs(continuing)).toEqual([])
    expect(slugs(fresh)).toEqual(["e5", "e4"])
  })

  it("survives an empty list and an omitted progress argument", () => {
    expect(homeShelves([], [], 5)).toEqual({ continuing: [], fresh: [] })
    expect(slugs(homeShelves(five, undefined, 1).fresh)).toEqual(["e5"])
  })
})

describe("formatListDate", () => {
  it("reads the list's M/D/YYYY", () => {
    expect(formatListDate("10/29/2024")).toBe("Oct 29, 2024")
    expect(formatListDate("7/6/2026")).toBe("Jul 6, 2026")
  })

  /*
   * The exact strings are the locale contract. A unit test cannot change the ambient locale in
   * process — ICU resolves it at startup — so the pin is what these assertions encode, and the
   * `LANG=de_DE.UTF-8 pnpm build` step in the plan is what actually exercises a different one.
   */

  it("rejects an ISO date instead of shifting it", () => {
    /*
     * The case the hand-rolled parse exists for. `M/D/YYYY` parses to local midnight and formats
     * back to the same day, so it is stable on its own; `2024-10-29` parses as *UTC* midnight and
     * formats into the previous day anywhere west of Greenwich. Refusing the shape it cannot
     * round-trip is cheaper than trying to detect which shape arrived.
     */
    expect(formatListDate("2024-10-29")).toBeNull()
  })

  it("returns null rather than a wrong date for anything else", () => {
    expect(formatListDate(undefined)).toBeNull()
    expect(formatListDate("")).toBeNull()
    expect(formatListDate("not a date")).toBeNull()
    // Would roll over to January 2025 if it were handed to Date.UTC unchecked.
    expect(formatListDate("13/1/2024")).toBeNull()
    expect(formatListDate("1/32/2024")).toBeNull()
  })
})

describe("toListEntry", () => {
  it("keeps the fields list pages read and drops the rest", () => {
    const row = {
      id: 3,
      slug: "s",
      name: "N",
      imageURL: "/a.jpg",
      date: "1/2/2026",
      durationSeconds: 60,
      publisher: "P",
      channelSlug: "p",
      channelImageURL: "/channel-art/p.jpg",
      channelHost: "H",
      description: "long text",
      duration: "1m",
      url: "https://example.com",
    }
    expect(toListEntry(row)).toEqual({
      id: 3,
      slug: "s",
      name: "N",
      imageURL: "/a.jpg",
      date: "1/2/2026",
      durationSeconds: 60,
      publisher: "P",
      channelSlug: "p",
      channelImageURL: "/channel-art/p.jpg",
      channelHost: "H",
    })
  })
})
