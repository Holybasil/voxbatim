import { describe, expect, it } from "vitest"

import { arrivesByLink, episodeIntent, fromHref, occurrenceAt, sentenceHref } from "./episode-intent"

describe("episodeIntent", () => {
  it("asks for nothing without a query", () => {
    expect(episodeIntent("")).toEqual({ sentence: null, from: null, n: 0, play: false, resume: false })
  })

  it("decodes the sentence, with + and %20 both read as a space", () => {
    expect(episodeIntent("?sentence=It%27s+not%20that.").sentence).toBe("It's not that.")
  })

  it("treats an empty sentence as none", () => {
    expect(episodeIntent("?sentence=").sentence).toBeNull()
  })

  it("reads the occurrence as a non-negative integer, anything else as 0", () => {
    expect(episodeIntent("?sentence=Hi.&n=3").n).toBe(3)
    expect(episodeIntent("?sentence=Hi.").n).toBe(0)
    for (const bad of ["-1", "1.5", "x", "", "1e2", " 2"]) expect(episodeIntent(`?sentence=Hi.&n=${bad}`).n).toBe(0)
  })

  it("plays only for play=1", () => {
    expect(episodeIntent("?play=1").play).toBe(true)
    expect(episodeIntent("?play=true").play).toBe(false)
    expect(episodeIntent("?play=0").play).toBe(false)
  })

  it("reads both together", () => {
    expect(episodeIntent("?sentence=Hi.&n=2&play=1")).toEqual({
      sentence: "Hi.",
      from: null,
      n: 2,
      play: true,
      resume: false,
    })
  })
})

describe("sentenceHref", () => {
  it("round-trips through episodeIntent", () => {
    const href = sentenceHref("ep-a", "It's 50% & done?", 2)
    expect(href.startsWith("/podcasts/ep-a?")).toBe(true)
    expect(episodeIntent(href.slice(href.indexOf("?")))).toEqual({
      sentence: "It's 50% & done?",
      from: null,
      n: 2,
      play: false,
      resume: false,
    })
  })

  it("leaves n out for the first occurrence", () => {
    expect(sentenceHref("ep-a", "Hi.")).toBe("/podcasts/ep-a?sentence=Hi.")
    expect(sentenceHref("ep-a", "Hi.", 0)).toBe("/podcasts/ep-a?sentence=Hi.")
  })

  it("marks a return from sign-in as resuming, and only when asked", () => {
    const href = sentenceHref("ep-a", "Hi.", 1, { resume: true })
    expect(href).toBe("/podcasts/ep-a?sentence=Hi.&n=1&resume=1")
    expect(episodeIntent(href.slice(href.indexOf("?"))).resume).toBe(true)
    expect(episodeIntent("?sentence=Hi.").resume).toBe(false)
    expect(episodeIntent("?sentence=Hi.&resume=true").resume).toBe(false)
  })
})

describe("fromHref", () => {
  it("round-trips through episodeIntent", () => {
    const href = fromHref("ep-a", "It's 50% & done", 1)
    expect(href).toBe("/podcasts/ep-a?from=It%27s+50%25+%26+done&n=1")
    expect(episodeIntent(href.slice(href.indexOf("?")))).toEqual({
      sentence: null,
      from: "It's 50% & done",
      n: 1,
      play: false,
      resume: false,
    })
  })

  it("lets a sentence win over a start", () => {
    expect(episodeIntent("?sentence=Hi.&from=Hello").from).toBeNull()
  })

  it("treats an empty start as none", () => {
    expect(episodeIntent("?from=").from).toBeNull()
  })
})

describe("arrivesByLink", () => {
  it("is true for a sentence or a note link", () => {
    expect(arrivesByLink(episodeIntent("?sentence=Hi."))).toBe(true)
    expect(arrivesByLink(episodeIntent("?from=Hello+there"))).toBe(true)
  })

  it("is false for a plain visit, the listen pill and a return from sign-in", () => {
    expect(arrivesByLink(episodeIntent(""))).toBe(false)
    expect(arrivesByLink(episodeIntent("?play=1"))).toBe(false)
    expect(arrivesByLink(episodeIntent("?sentence=Hi.&resume=1"))).toBe(false)
  })
})

describe("occurrenceAt", () => {
  const rows = [{ text: "Yeah." }, { text: "No." }, { text: "Yeah." }, { text: "Yeah." }]

  it("counts earlier rows with the same text, from 0", () => {
    expect(rows.map((_, line) => occurrenceAt(rows, line))).toEqual([0, 0, 1, 2])
  })
})
