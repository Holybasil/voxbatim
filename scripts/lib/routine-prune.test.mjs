import assert from "node:assert/strict"
import { describe, it } from "node:test"

import { latestNightName, pruneList } from "./routine-prune.mjs"

const now = Date.parse("2026-12-14T12:00:00Z")
const day = 86_400_000
const empty = { runs: [], newEpisode: [], probes: [], captions: [] }
const prune = (tree, opts = {}) =>
  pruneList({ ...empty, ...tree }, { now, live: new Set(), latestNight: null, ...opts }).sort()

describe("pruneList: runs", () => {
  const run = (name, ageDays, entries) => ({
    name,
    entries: entries.map(e => ({ name: e, newestMs: now - ageDays * day })),
  })

  it("keeps only sponsors.json of a live episode untouched for 14 days", () => {
    const runs = [run("old-live", 15, ["state.json", "sponsors.json", "ingest.log", "captions.json"])]
    assert.deepEqual(prune({ runs }, { live: new Set(["old-live"]) }), [
      "runs/old-live/captions.json",
      "runs/old-live/ingest.log",
      "runs/old-live/state.json",
    ])
  })

  it("trashes the whole folder when it has no sponsors.json", () => {
    const runs = [run("no-sponsors", 20, ["state.json", "ingest.log"])]
    assert.deepEqual(prune({ runs }, { live: new Set(["no-sponsors"]) }), ["runs/no-sponsors"])
  })

  it("leaves a run touched within 14 days", () => {
    const runs = [run("recent", 13, ["state.json", "ingest.log"])]
    assert.deepEqual(prune({ runs }, { live: new Set(["recent"]) }), [])
  })

  it("does not count a recently rewritten sponsors.json as use", () => {
    const runs = [
      {
        name: "backfilled",
        entries: [
          { name: "sponsors.json", newestMs: now - 2 * day },
          { name: "ingest.log", newestMs: now - 40 * day },
        ],
      },
    ]
    assert.deepEqual(prune({ runs }, { live: new Set(["backfilled"]) }), ["runs/backfilled/ingest.log"])
  })

  it("leaves an episode that is not live, however old", () => {
    const runs = [run("held", 90, ["state.json", "ingest.log"])]
    assert.deepEqual(prune({ runs }), [])
  })
})

describe("pruneList: new-episode", () => {
  it("keeps offered.json and selected.json of a night older than 30 days", () => {
    const newEpisode = [
      { name: "2026-11-13-2101", entries: ["offered.json", "selected.json", "report.md", "clips", "line-96.png"] },
    ]
    assert.deepEqual(prune({ newEpisode }), [
      "new-episode/2026-11-13-2101/clips",
      "new-episode/2026-11-13-2101/line-96.png",
      "new-episode/2026-11-13-2101/report.md",
    ])
  })

  it("trashes a whole old night that holds neither", () => {
    const newEpisode = [{ name: "2026-10-24", entries: ["report.md", "session.txt"] }]
    assert.deepEqual(prune({ newEpisode }), ["new-episode/2026-10-24"])
  })

  it("leaves a night within 30 days", () => {
    const newEpisode = [{ name: "2026-11-15-2101", entries: ["report.md"] }]
    assert.deepEqual(prune({ newEpisode }), [])
  })

  it("leaves the night latest.md points to, however old", () => {
    const newEpisode = [{ name: "2026-10-01-2101", entries: ["report.md"] }]
    assert.deepEqual(prune({ newEpisode }, { latestNight: "2026-10-01-2101" }), [])
  })
})

describe("pruneList: dated files", () => {
  it("trashes probes after 7 days, captions after 30", () => {
    const tree = {
      probes: ["2026-12-06-212732.txt", "2026-12-08-090000.txt"],
      captions: ["2026-11-13-library.md", "2026-11-15-some-episode.md"],
    }
    assert.deepEqual(prune(tree), ["captions/2026-11-13-library.md", "probes/2026-12-06-212732.txt"])
  })

  it("leaves a name without a date", () => {
    assert.deepEqual(prune({ probes: ["notes.txt"], newEpisode: [{ name: "scratch", entries: ["a"] }] }), [])
  })
})

describe("latestNightName", () => {
  it("reads the night folder latest.md points to", () => {
    assert.equal(latestNightName("→ routine/new-episode/2026-12-13-2101/\n"), "2026-12-13-2101")
  })

  it("is null for anything else", () => {
    assert.equal(latestNightName("→ routine/probes/\n"), null)
    assert.equal(latestNightName(""), null)
  })
})
