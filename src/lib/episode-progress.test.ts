import { describe, expect, it } from "vitest"

import type { EpisodeCompletion } from "./episode-completions"
import {
  END_MARGIN_SECONDS,
  type EpisodeProgress,
  MIN_POSITION_DELTA_SECONDS,
  MIN_RESUME_SECONDS,
  PUT_BACK_HOLD_MS,
  RESUME_TAKEOVER_SECONDS,
  WRITE_INTERVAL_MS,
  formatDuration,
  isEpisodeProgress,
  linkVisitPosition,
  listenState,
  mergePulledProgress,
  progressFraction,
  remainingSeconds,
  resumeCorrection,
  resumePosition,
  settlePutBacks,
  shouldApplyResume,
  shouldWrite,
  withPutBacks,
} from "./episode-progress"

const row = (over: Partial<EpisodeProgress> = {}): EpisodeProgress => ({
  slug: "an-episode",
  positionSeconds: 300,
  durationSeconds: 1800,
  updatedAt: "2026-08-01T00:00:00.000Z",
  ...over,
})

const completion: EpisodeCompletion = { slug: "an-episode", finishedAt: "2026-09-09T12:00:00.000Z" }

describe("shouldWrite", () => {
  const base = { now: 100_000, positionSeconds: 300, lastWriteAt: 0, lastWritePosition: 0 }

  it("writes the first time, once the playhead has actually moved", () => {
    expect(shouldWrite({ ...base, lastWriteAt: null, positionSeconds: 30 })).toBe(true)
  })

  it("does not write a first row for a playhead still at the start", () => {
    // Storing zero would make "never opened" and "opened and did not listen" the same row.
    expect(shouldWrite({ ...base, lastWriteAt: null, positionSeconds: 0 })).toBe(false)
    expect(shouldWrite({ ...base, lastWriteAt: null, positionSeconds: MIN_POSITION_DELTA_SECONDS - 0.01 })).toBe(false)
  })

  it("waits out the interval while playing", () => {
    // timeupdate fires ~4x/sec; without this a 30-minute episode is ~14,000 requests.
    expect(shouldWrite({ ...base, now: WRITE_INTERVAL_MS - 1, lastWriteAt: 0 })).toBe(false)
    expect(shouldWrite({ ...base, now: WRITE_INTERVAL_MS, lastWriteAt: 0 })).toBe(true)
  })

  it("skips the interval when forced — pausing, hiding, leaving", () => {
    expect(shouldWrite({ ...base, now: 10, lastWriteAt: 0, force: true })).toBe(true)
  })

  it("refuses even a forced write when the playhead has not moved", () => {
    // A pause that changed nothing has nothing new to say, and would rewrite its own row.
    expect(shouldWrite({ ...base, positionSeconds: 300, lastWritePosition: 300, force: true })).toBe(false)
    expect(shouldWrite({ ...base, positionSeconds: 300.5, lastWritePosition: 300, force: true })).toBe(false)
  })

  it("never writes for a visit that arrived by a link, forced or not", () => {
    expect(shouldWrite({ ...base, now: WRITE_INTERVAL_MS, arrivedByLink: true })).toBe(false)
    expect(shouldWrite({ ...base, now: 10, force: true, arrivedByLink: true })).toBe(false)
    expect(shouldWrite({ ...base, lastWriteAt: null, positionSeconds: 30, arrivedByLink: true })).toBe(false)
  })

  it("writes after a seek backwards, not only forwards", () => {
    expect(shouldWrite({ ...base, now: WRITE_INTERVAL_MS, positionSeconds: 30, lastWritePosition: 900 })).toBe(true)
  })

  it("refuses a position that is not a usable number", () => {
    for (const positionSeconds of [Number.NaN, Number.POSITIVE_INFINITY, -1]) {
      expect(shouldWrite({ ...base, positionSeconds, force: true })).toBe(false)
    }
  })
})

describe("resumePosition", () => {
  it("returns the stored position", () => {
    expect(resumePosition(row({ positionSeconds: 420 }))).toBe(420)
  })

  it("is null when there is no row at all", () => {
    expect(resumePosition(undefined)).toBeNull()
    expect(resumePosition(null)).toBeNull()
  })

  it("is null near the start, where resuming and not resuming are the same thing", () => {
    expect(resumePosition(row({ positionSeconds: MIN_RESUME_SECONDS - 0.1 }))).toBeNull()
  })

  it("starts resuming at fifteen seconds, the one threshold the bar and Continue share", () => {
    expect(MIN_RESUME_SECONDS).toBe(15)
    expect(resumePosition(row({ positionSeconds: 14 }))).toBeNull()
    expect(resumePosition(row({ positionSeconds: 15 }))).toBe(15)
  })

  it("is null near the end, because there is nothing left to resume into", () => {
    /*
     * Dropping someone into the last seconds of an episode they finished is worse than starting
     * over: the fix is to scrub back to the beginning, which is the work this feature exists to save.
     */
    expect(resumePosition(row({ positionSeconds: 1800 - END_MARGIN_SECONDS }))).toBeNull()
    expect(resumePosition(row({ positionSeconds: 1800 }))).toBeNull()
    expect(resumePosition(row({ positionSeconds: 1800 - END_MARGIN_SECONDS - 1 }))).toBe(1800 - END_MARGIN_SECONDS - 1)
  })

  it("still resumes when the duration was never recorded", () => {
    // An unknown duration is no reason to throw away a known position.
    expect(resumePosition(row({ positionSeconds: 900, durationSeconds: null }))).toBe(900)
  })

  it("is null once the reader declared the episode finished, wherever the playhead is", () => {
    expect(resumePosition(row({ positionSeconds: 900 }), completion)).toBeNull()
    expect(resumePosition(row({ positionSeconds: 900, durationSeconds: null }), completion)).toBeNull()
  })
})

describe("shouldApplyResume", () => {
  it("seeks a playhead still sitting at the start", () => {
    /*
     * Including while the audio is already playing, which is the regression this exists for. A
     * `!paused` test here read the page's own `?play=1` playback as a reader taking over — `play()`
     * flips `paused` synchronously — declined, and left the episode running from zero.
     */
    expect(shouldApplyResume(0)).toBe(true)
    expect(shouldApplyResume(RESUME_TAKEOVER_SECONDS)).toBe(true)
  })

  it("declines once the playhead has moved, whoever moved it", () => {
    // ?sentence=, a scrub, a gap-skip. Who chose the position does not make it less chosen.
    expect(shouldApplyResume(RESUME_TAKEOVER_SECONDS + 0.01)).toBe(false)
    expect(shouldApplyResume(600)).toBe(false)
  })

  it("declines a currentTime that is not a usable number", () => {
    expect(shouldApplyResume(Number.NaN)).toBe(false)
    expect(shouldApplyResume(Number.POSITIVE_INFINITY)).toBe(false)
  })

  it("takes over a playhead still where the resume itself left it", () => {
    expect(shouldApplyResume(11.92, 11.92)).toBe(true)
    expect(shouldApplyResume(11.92 + RESUME_TAKEOVER_SECONDS, 11.92)).toBe(true)
  })

  it("declines once something else moved the playhead away from where the resume left it", () => {
    expect(shouldApplyResume(11.92 + RESUME_TAKEOVER_SECONDS + 0.01, 11.92)).toBe(false)
    expect(shouldApplyResume(600, 11.92)).toBe(false)
    expect(shouldApplyResume(Number.NaN, 11.92)).toBe(false)
  })
})

describe("resumeCorrection", () => {
  it("does nothing when the server agrees with what the cache aimed at", () => {
    expect(resumeCorrection({ aimed: 300, server: 300, currentTime: 300, landed: true })).toBeNull()
    expect(resumeCorrection({ aimed: 300, server: 300.4, currentTime: 0, landed: false })).toBeNull()
    expect(resumeCorrection({ aimed: null, server: null, currentTime: 0, landed: false })).toBeNull()
  })

  it("retargets a seek still waiting for the audio", () => {
    expect(resumeCorrection({ aimed: 300, server: 900, currentTime: 0, landed: false })).toEqual({ seekTo: 900 })
    expect(resumeCorrection({ aimed: null, server: 900, currentTime: 0, landed: false })).toEqual({ seekTo: 900 })
    expect(resumeCorrection({ aimed: 300, server: null, currentTime: 0, landed: false })).toEqual({ seekTo: null })
  })

  it("moves a landed playhead the reader has not touched", () => {
    expect(resumeCorrection({ aimed: 300, server: 900, currentTime: 300.2, landed: true })).toEqual({ seekTo: 900 })
    expect(resumeCorrection({ aimed: 300, server: null, currentTime: 300, landed: true })).toEqual({ seekTo: null })
  })

  it("leaves a playhead the reader has moved since the seek landed", () => {
    expect(
      resumeCorrection({ aimed: 300, server: 900, currentTime: 300 + RESUME_TAKEOVER_SECONDS + 0.1, landed: true }),
    ).toBeNull()
    expect(resumeCorrection({ aimed: 300, server: 900, currentTime: 42, landed: true })).toBeNull()
  })
})

describe("progressFraction", () => {
  it("is the fraction listened", () => {
    expect(progressFraction(row({ positionSeconds: 900, durationSeconds: 1800 }))).toBe(0.5)
  })

  it("is null when the duration is unknown, rather than zero", () => {
    // A bar at zero claims "not started". "We do not know" is a different claim, and the true one.
    expect(progressFraction(row({ durationSeconds: null }))).toBeNull()
    expect(progressFraction(row({ durationSeconds: 0 }))).toBeNull()
  })

  it("clamps rather than overflowing the bar", () => {
    expect(progressFraction(row({ positionSeconds: 2000, durationSeconds: 1800 }))).toBe(1)
  })

  it("is null with no row", () => {
    expect(progressFraction(undefined)).toBeNull()
  })
})

describe("listenState", () => {
  it("says nothing before anything has been asked", () => {
    /*
     * The fourth value, and the one that is not a state to render. Signed out, or before the pull
     * lands, nothing has been established — "unplayed" would be a claim, and the wrong one for
     * anybody who has listened on another device.
     */
    expect(listenState(undefined, undefined, false)).toBe("unknown")
    expect(listenState(row(), undefined, false)).toBe("unknown")
    expect(listenState(undefined, completion, false)).toBe("unknown")
  })

  it("is unplayed with no row", () => {
    expect(listenState(undefined, undefined, true)).toBe("unplayed")
  })

  it("is unplayed for a row that never reached the resume threshold", () => {
    // A tap, not a listen. A bar too thin to see is worse than no bar.
    expect(listenState(row({ positionSeconds: MIN_RESUME_SECONDS - 0.1 }), undefined, true)).toBe("unplayed")
  })

  it("is in-progress in the middle", () => {
    expect(listenState(row({ positionSeconds: 900 }), undefined, true)).toBe("in-progress")
  })

  it("is not finished at the end unless declared, and offers a fresh start instead", () => {
    expect(listenState(row({ positionSeconds: 1800 - END_MARGIN_SECONDS }), undefined, true)).toBe("unplayed")
    expect(listenState(row({ positionSeconds: 1800 }), undefined, true)).toBe("unplayed")
    expect(listenState(row({ positionSeconds: 1800 - END_MARGIN_SECONDS - 1 }), undefined, true)).toBe("in-progress")
  })

  it("is finished once declared, whatever the position says", () => {
    expect(listenState(row({ positionSeconds: 900 }), completion, true)).toBe("finished")
    expect(listenState(row({ positionSeconds: MIN_RESUME_SECONDS - 0.1 }), completion, true)).toBe("finished")
    expect(listenState(undefined, completion, true)).toBe("finished")
  })
})

describe("remainingSeconds", () => {
  it("is what is left", () => {
    expect(remainingSeconds(row({ positionSeconds: 300, durationSeconds: 1800 }))).toBe(1500)
  })

  it("never goes negative", () => {
    expect(remainingSeconds(row({ positionSeconds: 2000, durationSeconds: 1800 }))).toBe(0)
  })

  it("is null when there is no duration to subtract from", () => {
    expect(remainingSeconds(row({ durationSeconds: null }))).toBeNull()
    expect(remainingSeconds(undefined)).toBeNull()
  })
})

describe("formatDuration", () => {
  it("reads as hours and minutes past an hour", () => {
    expect(formatDuration(4080)).toBe("1h 8m")
    expect(formatDuration(3600)).toBe("1h")
  })

  it("reads as minutes below an hour", () => {
    expect(formatDuration(2243)).toBe("37m")
    expect(formatDuration(240)).toBe("4m")
  })

  it("rounds minutes rather than flooring them", () => {
    // 3m59s is "4m" to someone deciding whether to start it, not "3m".
    expect(formatDuration(239)).toBe("4m")
  })

  it("falls back to seconds under a minute, because 0m is not an answer", () => {
    expect(formatDuration(40)).toBe("40s")
    expect(formatDuration(0)).toBe("0s")
  })

  it("returns an empty string for anything unusable rather than NaN", () => {
    for (const bad of [null, undefined, Number.NaN, Number.POSITIVE_INFINITY, -1]) {
      expect(formatDuration(bad as number)).toBe("")
    }
  })
})

describe("isEpisodeProgress", () => {
  it("accepts a well-formed row", () => {
    expect(isEpisodeProgress(row())).toBe(true)
    expect(isEpisodeProgress(row({ durationSeconds: null }))).toBe(true)
  })

  it("rejects anything that would poison the cache", () => {
    // Our own server, but still JSON off a network. A bad row must not reach a component.
    for (const bad of [
      null,
      undefined,
      "a string",
      { ...row(), slug: "" },
      { ...row(), slug: 42 },
      { ...row(), positionSeconds: "300" },
      { ...row(), positionSeconds: Number.NaN },
      { ...row(), positionSeconds: -1 },
      { ...row(), durationSeconds: "1800" },
      { ...row(), updatedAt: 0 },
    ]) {
      expect(isEpisodeProgress(bad)).toBe(false)
    }
  })
})

describe("mergePulledProgress", () => {
  it("takes the server wholesale when nothing was written meanwhile", () => {
    const server = [row({ slug: "a", positionSeconds: 10 })]
    expect(mergePulledProgress(server, [], new Set())).toEqual(server)
  })

  it("keeps a row written while the pull was in flight", () => {
    /*
     * The order this exists for: a page mounts and starts a pull, playback moves the playhead past
     * the write threshold and commits optimistically, and only then does the pull return — carrying
     * the server's copy from before that write. Replacing wholesale rolls the position backwards for
     * up to fifteen seconds, which is long enough to see.
     */
    const server = [row({ slug: "a", positionSeconds: 10 })]
    const local = [row({ slug: "a", positionSeconds: 300 })]

    const merged = mergePulledProgress(server, local, new Set(["a"]))
    expect(merged).toHaveLength(1)
    expect(merged[0].positionSeconds).toBe(300)
  })

  it("still adopts the server's other episodes", () => {
    // Only the slug this tab wrote is protected; everything else is the server's to state.
    const server = [row({ slug: "a", positionSeconds: 10 }), row({ slug: "b", positionSeconds: 20 })]
    const local = [row({ slug: "a", positionSeconds: 300 })]

    const merged = mergePulledProgress(server, local, new Set(["a"]))
    expect(merged.map(r => [r.slug, r.positionSeconds])).toEqual([
      ["a", 300],
      ["b", 20],
    ])
  })

  it("keeps a locally written episode the server has never heard of", () => {
    // The first write for an episode races its own pull; dropping it would lose the row entirely.
    const local = [row({ slug: "new", positionSeconds: 42 })]
    expect(mergePulledProgress([], local, new Set(["new"]))).toEqual(local)
  })

  it("ignores a written slug with no local row", () => {
    const server = [row({ slug: "a", positionSeconds: 10 })]
    expect(mergePulledProgress(server, [], new Set(["gone"]))).toEqual(server)
  })
})

describe("withPutBacks", () => {
  const now = Date.parse("2026-12-03T06:00:00.000Z")

  it("reads an episode put back moments ago as position 0, whatever the row says", () => {
    const rows = [row({ slug: "a", positionSeconds: 59 }), row({ slug: "b", positionSeconds: 300 })]
    const shown = withPutBacks(rows, [{ slug: "a", at: now - 2_000 }], now)
    expect(shown.map(r => [r.slug, r.positionSeconds])).toEqual([
      ["a", 0],
      ["b", 300],
    ])
  })

  it("lets the row speak again once the hold has passed", () => {
    const rows = [row({ slug: "a", positionSeconds: 59 })]
    expect(withPutBacks(rows, [{ slug: "a", at: now - PUT_BACK_HOLD_MS }], now)[0].positionSeconds).toBe(59)
  })
})

describe("settlePutBacks", () => {
  const now = Date.parse("2026-12-03T06:00:00.000Z")

  it("keeps a put-back while the server still has the old position", () => {
    const marks = [{ slug: "a", at: now - 1_000 }]
    expect(settlePutBacks(marks, [row({ slug: "a", positionSeconds: 59 })], now)).toEqual(marks)
  })

  it("drops it once the server has the write", () => {
    const marks = [{ slug: "a", at: now - 1_000 }]
    expect(settlePutBacks(marks, [row({ slug: "a", positionSeconds: 0 })], now)).toEqual([])
  })

  it("drops it when the server has no row for the episode", () => {
    expect(settlePutBacks([{ slug: "a", at: now - 1_000 }], [], now)).toEqual([])
  })

  it("drops it once the hold has passed", () => {
    const marks = [{ slug: "a", at: now - PUT_BACK_HOLD_MS }]
    expect(settlePutBacks(marks, [row({ slug: "a", positionSeconds: 59 })], now)).toEqual([])
  })
})

describe("linkVisitPosition", () => {
  it("reads this episode's position", () => {
    expect(linkVisitPosition({ slug: "a", position: 1200 }, "a")).toBe(1200)
    expect(linkVisitPosition({ slug: "a", position: 0 }, "a")).toBe(0)
  })

  it("ignores another episode's entry", () => {
    expect(linkVisitPosition({ slug: "b", position: 1200 }, "a")).toBeNull()
  })

  it("ignores anything that is not a position", () => {
    for (const entry of [undefined, null, 1200, "a", {}, { slug: "a" }, { slug: "a", position: "1200" }])
      expect(linkVisitPosition(entry, "a")).toBeNull()
    for (const position of [-1, Number.NaN, Number.POSITIVE_INFINITY])
      expect(linkVisitPosition({ slug: "a", position }, "a")).toBeNull()
  })
})
