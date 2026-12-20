import assert from "node:assert/strict"
import { describe, it } from "node:test"

import { type Night, priorNight } from "./prior-night.ts"

const today = "2026-12-20"
const url = "https://podcasts.apple.com/us/podcast/x/id1?i=2"
const night = (over: Partial<Night>): Night => ({
  day: "2026-12-19",
  folder: "routine/new-episode/2026-12-19-2101",
  offered: true,
  selected: { url, title: "Bobby Chiu on drawing", show: "Lenny's Podcast" },
  slug: "bobby-chiu",
  held: null,
  parked: null,
  commit: null,
  summary: { status: "waiting", stoppedAt: [], waitingOn: ["read 3 translation / fragment / seam lines"] },
  ...over,
})
const LAST = "routine/new-episode/2026-12-19-2101"
const session = (folder: string) => ({ name: `voxbatim-new-episode-${folder.slice(-15)}`, folder })
const check = (over: Partial<Parameters<typeof priorNight>[0]>) =>
  priorNight({ today, live: [], nights: [], onMain: new Set(), branches: [], ...over })

describe("priorNight", () => {
  it("closes last night's session when nobody picked an episode", () => {
    const r = check({ live: [session(LAST)], nights: [night({ selected: null, slug: null, summary: null })] })
    assert.deepEqual(r, { action: "close", close: ["voxbatim-new-episode-2026-12-19-2101"], notice: null })
  })

  it("closes a live session with no night folder at all", () => {
    assert.deepEqual(check({ live: [{ name: "voxbatim-new-episode-2026-12-19", folder: null }] }).close, [
      "voxbatim-new-episode-2026-12-19",
    ])
  })

  it("blocks, and does not close, a live session that has neither offered candidates nor picked yet", () => {
    const fresh = night({ offered: false, selected: null, slug: null, summary: null })
    const r = check({ live: [session(LAST)], nights: [fresh] })
    assert.equal(r.action, "block")
    assert.deepEqual(r.close, [])
    assert.match(
      r.notice!,
      /the 12-19 session has offered no candidates and has no pick yet, session “new-episode 2026-12-19-2101” is still open/,
    )
  })

  it("blocks when last night's session is still waiting mid-way, naming night, title, step and session", () => {
    const r = check({ live: [session(LAST)], nights: [night({})] })
    assert.equal(r.action, "block")
    assert.deepEqual(r.close, [])
    assert.equal(
      r.notice,
      "No candidates tonight: 12-19's “Bobby Chiu on drawing” is not live, not committed, waiting for your answer, session “new-episode 2026-12-19-2101” is still open",
    )
  })

  it("names the step a live session stopped at", () => {
    const summary = { status: "needs-judgment", stoppedAt: [{ step: "captions" }], waitingOn: [] }
    const r = check({ live: [session(LAST)], nights: [night({ summary })] })
    assert.match(r.notice!, /not committed, stopped at captions, session “new-episode 2026-12-19-2101” is still open/)
  })

  it("blocks on an episode held on its branch, writing the branch state.json recorded", () => {
    const r = check({ nights: [night({ commit: "a83d3a6f00", held: "hold/bobby-chiu-2" })] })
    assert.equal(r.action, "block")
    assert.match(r.notice!, /“Bobby Chiu on drawing” is not live, committed and held on branch hold\/bobby-chiu-2$/)
  })

  it("blocks on an episode parked on its branch", () => {
    const r = check({ nights: [night({ parked: "parked/bobby-chiu" })] })
    assert.match(r.notice!, /is not live, stopped on branch parked\/bobby-chiu$/)
  })

  it("blocks on a commit left on local main that never reached GitHub", () => {
    const r = check({ nights: [night({ commit: "a83d3a6f00", summary: { status: "committed" } })] })
    assert.match(r.notice!, /is not live, committed on local main \(a83d3a6\), not pushed$/)
  })

  it("blocks on uncommitted files a session that ended left on main", () => {
    const r = check({ nights: [night({})] })
    assert.match(r.notice!, /is not live, not committed, its session has ended and left the files on main$/)
  })

  it("goes on when last night's episode is on origin/main, live session or not", () => {
    const done = night({ commit: "a83d3a6f00", summary: { status: "committed" } })
    assert.deepEqual(check({ nights: [done], onMain: new Set(["bobby-chiu"]) }), {
      action: "go",
      close: [],
      notice: null,
    })
    assert.equal(check({ live: [session(LAST)], nights: [done], onMain: new Set(["bobby-chiu"]) }).action, "go")
  })

  it("blocks when today's own session, started with a link, is still waiting", () => {
    const own = night({ day: today, folder: "routine/new-episode/2026-12-20-2014" })
    const r = check({ live: [session(own.folder)], nights: [own] })
    assert.match(r.notice!, /^No candidates tonight: 12-20's “Bobby Chiu on drawing” is not live/)
  })

  it("goes on when today's own episode is already on origin/main, even with its session still open", () => {
    const own = night({ day: today, folder: "routine/new-episode/2026-12-20-2014", commit: "a83d3a6f00" })
    assert.equal(check({ nights: [own], onMain: new Set(["bobby-chiu"]) }).action, "go")
    assert.deepEqual(check({ live: [session(own.folder)], nights: [own], onMain: new Set(["bobby-chiu"]) }), {
      action: "go",
      close: [],
      notice: null,
    })
  })

  it("still blocks on a session two nights back when last night was blocked and left no folder", () => {
    const old = night({ day: "2026-12-18", folder: "routine/new-episode/2026-12-18-2100" })
    const r = check({ live: [session(old.folder)], nights: [old] })
    assert.equal(r.action, "block")
    assert.match(r.notice!, /12-18's/)
  })

  it("judges a live session by its own folder and the day's other folders as ended", () => {
    const manual = night({ folder: "routine/new-episode/2026-12-19-2014", commit: "06029b85" })
    const scheduled = night({ selected: null, slug: null, summary: null })
    const r = check({ live: [session(LAST)], nights: [manual, scheduled], onMain: new Set(["bobby-chiu"]) })
    assert.deepEqual(r, { action: "close", close: ["voxbatim-new-episode-2026-12-19-2101"], notice: null })
  })

  it("goes on, with a sentence, when last night's pick failed to download and its session ended", () => {
    const r = check({ nights: [night({ slug: null, summary: null, selected: { url, title: "", show: "" } })] })
    assert.equal(r.action, "go")
    assert.equal(r.notice, `the episode picked on 12-19 (${url}) failed to download and was not added`)
  })

  it("ignores folders older than last night unless their session is still live", () => {
    const old = night({ day: "2026-12-17", folder: "routine/new-episode/2026-12-17-2100" })
    assert.equal(check({ nights: [old] }).action, "go")
  })

  it("lists older hold/ and parked/ branches whose episode is not on origin/main, in the go sentence", () => {
    const r = check({
      branches: ["hold/myles-palmer", "parked/old-one", "hold/shipped"],
      onMain: new Set(["shipped"]),
    })
    assert.equal(r.action, "go")
    assert.equal(r.notice, "branches still not live: hold/myles-palmer, parked/old-one")
  })

  it("does not list the blocking episode's own branch again", () => {
    const r = check({
      nights: [night({ held: "hold/bobby-chiu", commit: "a83d3a6f00" })],
      branches: ["hold/bobby-chiu"],
    })
    assert.doesNotMatch(r.notice!, /branches still not live/)
  })

  it("closes an unpicked session and still blocks on another night's unfinished episode", () => {
    const old = night({ day: "2026-12-18", folder: "routine/new-episode/2026-12-18-2100" })
    const last = night({ selected: null, slug: null, summary: null })
    const r = check({ live: [session(old.folder), session(LAST)], nights: [old, last] })
    assert.equal(r.action, "block")
    assert.deepEqual(r.close, ["voxbatim-new-episode-2026-12-19-2101"])
  })
})
