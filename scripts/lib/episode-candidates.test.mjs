import assert from "node:assert/strict"
import { describe, it } from "node:test"

import { cleanTrackUrl, libraryIndex, pickCandidates, staleOffers } from "./episode-candidates.mjs"

const library = libraryIndex([
  { id: 1, url: "https://podcasts.apple.com/us/podcast/a/id111?i=1000000000001" },
  { id: 2, url: "https://podcasts.apple.com/us/podcast/b/id222?i=1000000000002" },
])

const shows = [
  { id: 111, name: "Show A" },
  { id: 222, name: "Show B" },
  { id: 333, name: "Core Show", core: true },
]
const now = Date.parse("2026-11-02T00:00:00Z")

const episode = (collectionId, trackId, minutes, released, extra = {}) => ({
  wrapperType: "podcastEpisode",
  kind: "podcast-episode",
  collectionId,
  collectionName: `collection ${collectionId}`,
  trackId,
  trackName: `episode ${trackId}`,
  releaseDate: released,
  trackTimeMillis: minutes * 60_000,
  trackViewUrl: `https://podcasts.apple.com/us/podcast/x/id${collectionId}?i=${trackId}&uo=4`,
  description: "  A   description\nacross lines ",
  ...extra,
})

describe("libraryIndex", () => {
  it("collects every trackId and the show of the newest entry by id", () => {
    assert.deepEqual([...library.trackIds], ["1000000000001", "1000000000002"])
    assert.equal(library.latestShowId, "222")
  })
})

describe("staleOffers", () => {
  it("returns what was offered on three nights without being picked", () => {
    const nights = [
      { offered: ["a", "b", "c"], selected: "c" },
      { offered: ["a", "b", "d"], selected: "d" },
      { offered: ["a", "b", "e"], selected: "b" },
      { offered: ["a", "a"], selected: null },
    ]
    assert.deepEqual([...staleOffers(nights)], ["a"])
  })
})

describe("cleanTrackUrl", () => {
  it("keeps only the episode parameter", () => {
    assert.equal(
      cleanTrackUrl("https://podcasts.apple.com/us/podcast/x/id111?i=1000798549918&uo=4"),
      "https://podcasts.apple.com/us/podcast/x/id111?i=1000798549918",
    )
  })
})

describe("pickCandidates", () => {
  const pick = episodes => pickCandidates(episodes, { library, shows, now }).map(c => c.trackId)

  it("drops the show wrapper row and what the library already has", () => {
    assert.deepEqual(
      pick([
        { wrapperType: "track", kind: "podcast", collectionId: 111, trackId: 111 },
        episode(111, 1000000000001, 30, "2026-10-30T00:00:00Z"),
        episode(111, 1000000000003, 30, "2026-10-30T00:00:00Z"),
      ]),
      ["1000000000003"],
    )
  })

  it("drops episodes the reader declined", () => {
    const declined = new Set(["1000000000005"])
    const found = pickCandidates(
      [
        episode(111, 1000000000005, 30, "2026-10-30T00:00:00Z"),
        episode(111, 1000000000006, 30, "2026-10-30T00:00:00Z"),
      ],
      { library, shows, now, declined },
    )
    assert.deepEqual(
      found.map(c => c.trackId),
      ["1000000000006"],
    )
  })

  it("skips the show the newest library episode came from", () => {
    assert.deepEqual(pick([episode(222, 1000000000004, 30, "2026-10-30T00:00:00Z")]), [])
  })

  it("keeps only recent episodes of a shadowing length, newest first", () => {
    assert.deepEqual(
      pick([
        episode(111, 11, 30, "2026-10-01T00:00:00Z"),
        episode(111, 12, 30, "2026-08-01T00:00:00Z"),
        episode(111, 13, 15, "2026-10-20T00:00:00Z"),
        episode(111, 14, 130, "2026-10-20T00:00:00Z"),
        episode(111, 15, 93, "2026-10-25T00:00:00Z"),
      ]),
      ["15", "11"],
    )
  })

  it("says which candidates come from a core show", () => {
    const found = pickCandidates(
      [episode(333, 21, 85, "2026-10-25T00:00:00Z"), episode(111, 22, 30, "2026-10-25T00:00:00Z")],
      { library, shows, now },
    )
    assert.deepEqual(
      found.map(c => [c.show, c.core]),
      [
        ["Core Show", true],
        ["Show A", false],
      ],
    )
  })

  it("returns a clean link and a one-line description", () => {
    const [candidate] = pickCandidates([episode(111, 31, 30, "2026-10-30T00:00:00Z")], { library, shows, now })
    assert.equal(candidate.url, "https://podcasts.apple.com/us/podcast/x/id111?i=31")
    assert.equal(candidate.description, "A description across lines")
    assert.equal(candidate.minutes, 30)
  })
})
