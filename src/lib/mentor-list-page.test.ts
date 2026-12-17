import { describe, expect, it } from "vitest"

import type { KnowledgeNote } from "./knowledge-note"
import {
  type ListedEpisode,
  channelPage,
  channelsPage,
  episodeNotesPage,
  episodesPage,
  homePage,
  listContent,
  notesPage,
} from "./mentor-list-page"
import { pageBlock, pageSummary } from "./mentor-page-context"

const episode = (id: number, slug: string, channel: string, extra: Partial<ListedEpisode> = {}): ListedEpisode => ({
  id,
  slug,
  name: `Name ${slug}`,
  imageURL: "",
  date: "10/29/2024",
  durationSeconds: 1800,
  publisher: `Show ${channel}`,
  channelSlug: channel,
  channelHost: `Host ${channel}`,
  description: `About ${slug}, most of us can go a week`,
  ...extra,
})

const LIBRARY = [
  episode(1, "a", "x"),
  episode(2, "b", "x"),
  episode(3, "c", "y"),
  episode(4, "d", "y", { durationSeconds: 600 }),
]

const LISTENING = {
  progress: [
    { slug: "b", positionSeconds: 600, durationSeconds: 1800, updatedAt: "2026-11-30T10:00:00Z" },
    { slug: "a", positionSeconds: 2, durationSeconds: 1800, updatedAt: "2026-11-30T11:00:00Z" },
  ],
  completions: [{ slug: "c", finishedAt: "2026-11-20T18:00:00Z" }],
}

const NONE = { progress: [], completions: [] }

const view = (keys: string[], from = 0, total = keys.length) => ({ state: "shown" as const, keys, from, total })
const LOADING = { state: "loading" as const, keys: [], from: 0, total: 0 }

describe("homePage", () => {
  it("sends all three shelves: Continue with time left, New Episodes with length, every channel", () => {
    const page = homePage(LIBRARY, LISTENING)
    expect(page.summary).toBe("Home")
    expect(page.data.continue).toEqual([
      {
        episode: "Name b",
        channel: "Show x",
        minutes_left: 20,
        description_start: "About b, most of us can go a week",
      },
    ])
    expect(page.data.new_episodes).toEqual([
      { episode: "Name d", channel: "Show y", minutes: 10, description_start: "About d, most of us can go a week" },
      { episode: "Name a", channel: "Show x", minutes: 30, description_start: "About a, most of us can go a week" },
    ])
    expect(page.data.channels).toEqual([
      { channel: "Show y", host: "Host y", episodes: 2 },
      { channel: "Show x", host: "Host x", episodes: 2 },
    ])
  })

  it("says Continue has none when nothing is partway, rather than leaving it out", () => {
    const page = homePage(LIBRARY, NONE)
    expect(page.data.continue).toBe("none")
    expect(page.where).toMatch(/Continue/)
  })

  it("keeps twelve on each shelf, as the page shows", () => {
    const many = Array.from({ length: 20 }, (_, at) => episode(at + 1, `e${at}`, "x"))
    expect(homePage(many, NONE).data.new_episodes).toHaveLength(12)
  })
})

describe("episodesPage", () => {
  it("sends the rows on screen with where they sit in the list, and each one's listening", () => {
    const page = episodesPage({ show: "all", list: view(["b", "c", "d"], 5, 41) }, LIBRARY, LISTENING)
    expect(page.summary).toBe("Episodes, All")
    expect(page.where).toMatch(/All/)
    expect(page.where).toMatch(/6 to 8 of the 41/)
    expect(page.data.episodes).toEqual([
      {
        episode: "Name b",
        channel: "Show x",
        published: "Oct 29, 2024",
        minutes: 30,
        listening: "20 minutes left",
        description_start: "About b, most of us can go a week",
      },
      expect.objectContaining({ episode: "Name c", listening: "finished on 2026-11-21" }),
      expect.objectContaining({ episode: "Name d", listening: "not started" }),
    ])
  })

  it("counts a tap that never reached the resume point as not started", () => {
    const page = episodesPage({ show: "unfinished", list: view(["a"]) }, LIBRARY, LISTENING)
    expect(page.summary).toBe("Episodes, Unfinished")
    expect(page.data.episodes).toEqual([expect.objectContaining({ episode: "Name a", listening: "not started" })])
  })

  it("names a finished episode no longer in the library by its slug and says so", () => {
    const listening = { ...NONE, completions: [{ slug: "gone", finishedAt: "2026-11-02T01:00:00Z" }] }
    const page = episodesPage({ show: "finished", list: view(["gone"]) }, LIBRARY, listening)
    expect(page.data.episodes).toEqual([{ episode: "gone", not_in_library: true, listening: "finished on 2026-11-02" }])
  })

  it("says an empty list is empty", () => {
    const page = episodesPage({ show: "finished", list: view([]) }, LIBRARY, NONE)
    expect(page.data.episodes).toBe("none")
    expect(page.where).toMatch(/empty/)
  })

  it("says a list still loading has not shown yet, never that it is empty", () => {
    const page = episodesPage({ show: "finished", list: LOADING }, LIBRARY, NONE)
    expect(page.summary).toBe("Episodes, Finished")
    expect(page.where).toMatch(/not shown on the page yet/)
    expect(page.where).not.toMatch(/empty/)
    expect(page.data.episodes).toBeUndefined()
  })

  it("says so when the list has rows but none on screen", () => {
    const page = episodesPage({ show: "all", list: view([], 0, 41) }, LIBRARY, NONE)
    expect(page.where).toMatch(/none of the 41/i)
  })
})

describe("channelsPage and channelPage", () => {
  it("sends the channels on screen with their hosts and counts", () => {
    const page = channelsPage({ list: view(["x"], 1, 12) }, LIBRARY)
    expect(page.summary).toBe("Channels")
    expect(page.where).toMatch(/2 to 2 of the 12/)
    expect(page.data.channels).toEqual([{ channel: "Show x", host: "Host x", episodes: 2 }])
  })

  it("names the channel and sends its episodes on screen without repeating it", () => {
    const page = channelPage({ channelSlug: "y", list: view(["d", "c"]) }, LIBRARY, LISTENING)
    expect(page?.summary).toBe("Channel: Show y")
    expect(page?.data.channel).toEqual({ channel: "Show y", host: "Host y", episodes: 2 })
    expect(page?.data.episodes).toEqual([
      expect.objectContaining({ episode: "Name d", listening: "not started" }),
      expect.objectContaining({ episode: "Name c", listening: "finished on 2026-11-21" }),
    ])
    expect((page?.data.episodes as object[])[0]).not.toHaveProperty("channel")
  })

  it("keeps only that channel's episodes, and has nothing for a channel it does not know", () => {
    const page = channelPage({ channelSlug: "y", list: view(["a", "d"]) }, LIBRARY, LISTENING)
    expect(page?.data.episodes).toEqual([expect.objectContaining({ episode: "Name d" })])
    expect(channelPage({ channelSlug: "z", list: view(["a"]) }, LIBRARY, NONE)).toBeNull()
  })
})

describe("notesPage", () => {
  const note = (id: string, slug: string, body: string): KnowledgeNote => ({
    id,
    slug,
    firstOccurrence: 0,
    lines: [
      { text: "First line.", zh: "第一句。" },
      { text: "Second line.", zh: null },
    ],
    body,
    createdAt: "2026-11-25T17:00:00Z",
    updatedAt: "2026-11-25T17:00:00Z",
  })

  const HEARD = {
    totals: [
      { slug: "a", seconds: 4080 },
      { slug: "c", seconds: 5517 },
    ],
    completions: [{ slug: "c", finishedAt: "2026-11-20T18:00:00Z" }],
  }

  it("sends the episodes on screen in screen order: the episode, its notes, how long it was listened to", () => {
    const counts = [
      { slug: "a", count: 2 },
      { slug: "c", count: 1 },
      { slug: "gone", count: 3 },
    ]
    const page = notesPage({ list: view(["gone", "c", "a"], 0, 3) }, counts, LIBRARY, HEARD)
    expect(page.summary).toBe("Notes")
    expect(page.data.episodes).toEqual([
      { episode: "gone", notes: 3, listened: "Listened · 0s" },
      { episode: "Name c", notes: 1, listened: "Finished · 1h 32m" },
      { episode: "Name a", notes: 2, listened: "Listened · 1h 8m" },
    ])
  })

  it("leaves out an episode with no notes on the server", () => {
    const page = notesPage({ list: view(["a", "b"]) }, [{ slug: "a", count: 1 }], LIBRARY, HEARD)
    expect(page.data.episodes).toHaveLength(1)
  })

  it("tells loading from no notes", () => {
    expect(notesPage({ list: LOADING }, [], LIBRARY, HEARD).where).toMatch(/not shown on the page yet/)
    expect(notesPage({ list: view([]) }, [], LIBRARY, HEARD).data.episodes).toBe("none")
  })

  it("sends one episode's notes on screen in screen order: the lines, their words, the day", () => {
    const notes = [note("n1", "a", "Mine."), note("n2", "a", ""), note("n3", "b", "Elsewhere.")]
    const page = episodeNotesPage({ slug: "a", list: view(["n2", "n1", "n3"], 0, 3) }, notes, 2, LIBRARY, HEARD)
    expect(page.summary).toBe("Notes: Name a")
    expect(page.data.episode).toEqual({ episode: "Name a", notes: 2, listened: "Listened · 1h 8m" })
    expect(page.data.notes).toEqual([
      {
        lines: [
          { en: "First line.", zh: "第一句。" },
          { en: "Second line.", zh: null },
        ],
        their_note: "",
        noted_on: "2026-11-26",
      },
      expect.objectContaining({ their_note: "Mine." }),
    ])
  })

  it("names an episode no longer listed by its slug, and tells loading from no notes", () => {
    expect(episodeNotesPage({ slug: "gone", list: view([]) }, [], 0, LIBRARY, HEARD).summary).toBe("Notes: gone")
    expect(episodeNotesPage({ slug: "a", list: view([]) }, [], 0, LIBRARY, HEARD).data.notes).toBe("none")
    const loading = episodeNotesPage({ slug: "a", list: LOADING }, [], 4, LIBRARY, HEARD)
    expect(loading.where).toMatch(/not shown on the page yet/)
    expect(loading.data.episode).toEqual(expect.objectContaining({ notes: 4 }))
  })
})

describe("listContent", () => {
  it("puts what was read into the page block", async () => {
    const content = await listContent("channels", async () => channelsPage({ list: view(["x"]) }, LIBRARY))
    expect(pageSummary(content)).toBe("Channels")
    const data = JSON.parse(pageBlock(content).slice(7, -8))
    expect(data.where).toMatch(/Channels page/)
    expect(data.channels).toHaveLength(1)
  })

  it("falls back to the page's name when reading fails or finds nothing", async () => {
    const failed = await listContent("episodes", async () => {
      throw new Error("database down")
    })
    expect(failed).toEqual({ kind: "episodes" })
    expect(pageSummary(failed)).toBe("Episodes page")
    expect(await listContent("channel", async () => null)).toEqual({ kind: "channel" })
  })
})
