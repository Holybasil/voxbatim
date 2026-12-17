import { describe, expect, it } from "vitest"

import {
  captionHref,
  captionLine,
  captionQuery,
  countByEpisode,
  isPhraseQuery,
  isQuotedQuery,
  keepIds,
  listenedTimes,
  parseCaptionUrl,
  queryWords,
  rankEpisodes,
  rankLines,
  startsWithWord,
  wordRanges,
} from "./caption-search"

describe("parseCaptionUrl", () => {
  it("reads slug, line, occurrence, start second and translation", () => {
    expect(parseCaptionUrl("/ep-a/12?n=1&t=65&zh=%E4%BA%BA%E7%B1%BB+%26+more%3F")).toEqual({
      slug: "ep-a",
      line: 12,
      n: 1,
      t: 65,
      zh: "人类 & more?",
    })
  })

  it("gives null for a missing translation", () => {
    expect(parseCaptionUrl("/ep-a/0?n=0&t=0")?.zh).toBeNull()
  })

  it("rejects anything that is not a record url", () => {
    for (const bad of [
      "/ep-a",
      "/ep-a/x?n=0&t=0",
      "/ep-a/1?n=-1&t=0",
      "/ep-a/1?t=0",
      "ep-a/1?n=0&t=0",
      "/a/b/1?n=0&t=0",
    ])
      expect(parseCaptionUrl(bad)).toBeNull()
  })
})

describe("wordRanges", () => {
  it("maps whitespace word indexes to character ranges without edge punctuation", () => {
    const text = "Well, humans are bad at coding."
    expect(wordRanges(text, [1, 3]).map(([s, e]) => text.slice(s, e))).toEqual(["humans", "bad"])
    expect(wordRanges(text, [0, 5]).map(([s, e]) => text.slice(s, e))).toEqual(["Well", "coding"])
  })

  it("joins words that sit next to each other into one run", () => {
    const text = "Well, humans are bad at coding."
    expect(wordRanges(text, [3, 1, 2]).map(([s, e]) => text.slice(s, e))).toEqual(["humans are bad"])
    expect(wordRanges(text, [0, 1]).map(([s, e]) => text.slice(s, e))).toEqual(["Well", "humans"])
  })

  it("keeps an apostrophe inside a word and sorts and dedupes", () => {
    const text = "“I don't know,” she said."
    expect(wordRanges(text, [2, 1, 1]).map(([s, e]) => text.slice(s, e))).toEqual(["don't know"])
  })

  it("ignores indexes past the end and words that are all punctuation", () => {
    expect(wordRanges("So — yes.", [1, 9])).toEqual([])
  })
})

describe("captionLine", () => {
  it("builds a line from Pagefind data", () => {
    expect(
      captionLine("id1", { url: "/ep-a/3?n=0&t=9&zh=%E5%A5%BD", content: "Humans are bad.", locations: [0] }),
    ).toEqual({
      id: "id1",
      slug: "ep-a",
      line: 3,
      n: 0,
      t: 9,
      zh: "好",
      text: "Humans are bad.",
      ranges: [[0, 6]],
    })
  })

  it("drops a hit that matched nothing in the text", () => {
    expect(captionLine("id", { url: "/ep-a/3?n=0&t=9", content: "Hi.", locations: [] })).toBeNull()
  })

  it("drops a hit whose url cannot be read", () => {
    expect(captionLine("id", { url: "/ep-a", content: "Hi.", locations: [0] })).toBeNull()
  })
})

describe("captionHref", () => {
  it("links to the sentence with its occurrence and no time fragment", () => {
    expect(captionHref({ slug: "ep-a", text: "Yeah.", n: 2 })).toBe("/podcasts/ep-a?sentence=Yeah.&n=2")
    expect(captionHref({ slug: "ep-a", text: "Yeah.", n: 0 })).toBe("/podcasts/ep-a?sentence=Yeah.")
  })
})

describe("isPhraseQuery", () => {
  it("is true for two or more words that are not already quoted", () => {
    expect(isPhraseQuery("humans are")).toBe(true)
    expect(isPhraseQuery("  humans  ")).toBe(false)
    expect(isPhraseQuery('"humans are"')).toBe(false)
  })
})

describe("rankEpisodes", () => {
  const order = new Map([
    ["old", 1],
    ["mid", 2],
    ["new", 3],
    ["newest", 4],
  ])

  const rank = (input: Partial<Parameters<typeof rankEpisodes>[0]>) =>
    rankEpisodes({
      order,
      titleHits: [],
      phraseCounts: {},
      counts: {},
      wholeCounts: {},
      listened: new Map(),
      ...input,
    })

  it("puts title hits first, then phrase counts, then line counts, ties newest first", () => {
    expect(
      rank({
        titleHits: ["old"],
        phraseCounts: { mid: 1 },
        counts: { mid: 2, new: 9, newest: 9, old: 0 },
        wholeCounts: { mid: 2, new: 9, newest: 9 },
      }),
    ).toEqual(["old", "mid", "newest", "new"])
  })

  it("keeps a title hit with no caption lines and drops episodes not in the list or with no lines", () => {
    expect(rank({ titleHits: ["mid", "gone"], counts: { gone: 4, new: 0, old: 1 } })).toEqual(["mid", "old"])
  })

  it("orders title hits among themselves by the same keys", () => {
    expect(rank({ titleHits: ["old", "new"], counts: { old: 5, new: 1 } })).toEqual(["old", "new"])
  })

  it("puts listened episodes after title hits, most recently listened first", () => {
    expect(
      rank({
        titleHits: ["old"],
        counts: { old: 1, mid: 1, new: 9, newest: 1 },
        listened: new Map([
          ["mid", 100],
          ["newest", 200],
          ["old", 300],
        ]),
      }),
    ).toEqual(["old", "newest", "mid", "new"])
  })

  it("keeps today's order with nothing listened", () => {
    const counts = { old: 3, mid: 1, new: 2, newest: 1 }
    expect(rank({ counts, listened: new Map() })).toEqual(["old", "new", "newest", "mid"])
  })

  it("puts whole-word matches first within each tier", () => {
    expect(
      rank({
        titleHits: ["old", "mid"],
        counts: { old: 9, mid: 1, new: 9, newest: 1 },
        wholeCounts: { mid: 1, newest: 1 },
      }),
    ).toEqual(["mid", "old", "newest", "new"])
    expect(
      rank({
        counts: { old: 1, mid: 1, new: 1, newest: 1 },
        wholeCounts: { old: 1 },
        listened: new Map([
          ["old", 100],
          ["mid", 200],
        ]),
      }),
    ).toEqual(["old", "mid", "newest", "new"])
  })
})

describe("listenedTimes", () => {
  it("takes the progress time, or the finish time when that is later", () => {
    expect(
      listenedTimes(
        [
          { slug: "a", updatedAt: "2026-12-01T00:00:00Z" },
          { slug: "b", updatedAt: "2026-12-05T00:00:00Z" },
        ],
        [
          { slug: "a", finishedAt: "2026-12-03T00:00:00Z" },
          { slug: "b", finishedAt: "2026-12-04T00:00:00Z" },
          { slug: "c", finishedAt: "2026-12-06T00:00:00Z" },
        ],
      ),
    ).toEqual(
      new Map([
        ["a", Date.parse("2026-12-03T00:00:00Z")],
        ["b", Date.parse("2026-12-05T00:00:00Z")],
      ]),
    )
  })

  it("keeps a listened episode whose time cannot be read, last", () => {
    expect(listenedTimes([{ slug: "a", updatedAt: "x" }], [])).toEqual(new Map([["a", Number.NEGATIVE_INFINITY]]))
  })
})

describe("captionQuery", () => {
  it("searches a word of three or more letters as typed, every word to be matched whole", () => {
    expect(captionQuery("  gro ")).toEqual({ search: "gro", wholeLast: null, wholeWords: ["gro"] })
    expect(captionQuery("going tod")).toEqual({ search: "going tod", wholeLast: null, wholeWords: ["going", "tod"] })
  })

  it("searches a lone word under three letters as an exact word", () => {
    expect(captionQuery("gr")).toEqual({ search: '"gr"', wholeLast: null, wholeWords: [] })
    expect(captionQuery("I’m")).toEqual({ search: '"I’m"', wholeLast: null, wholeWords: [] })
  })

  it("keeps only lines where a short last word is whole", () => {
    expect(captionQuery("going to")).toEqual({ search: "going to", wholeLast: "to", wholeWords: ["going", "to"] })
    expect(captionQuery("gr going")).toEqual({ search: "gr going", wholeLast: null, wholeWords: ["gr", "going"] })
  })

  it("counts letters, not punctuation or accents", () => {
    expect(captionQuery("ok,").wholeLast).toBeNull()
    expect(captionQuery("ok,").search).toBe('"ok,"')
    expect(captionQuery("café").search).toBe("café")
  })

  it("leaves a quoted query and a query of punctuation alone", () => {
    expect(captionQuery('"going to"')).toEqual({ search: '"going to"', wholeLast: null, wholeWords: [] })
    expect(captionQuery(" - ")).toEqual({ search: "-", wholeLast: null, wholeWords: [] })
  })
})

describe("isQuotedQuery", () => {
  it("is true only when the whole query is quoted", () => {
    expect(isQuotedQuery(' "going to" ')).toBe(true)
    expect(isQuotedQuery('going "to"')).toBe(false)
  })
})

describe("keepIds and countByEpisode", () => {
  it("keeps ids in every set, in their order, and counts them by episode", () => {
    const kept = keepIds(["c", "a", "b", "d"], [new Set(["a", "b", "c"]), new Set(["c", "b"])])
    expect(kept).toEqual(["c", "b"])
    expect(
      countByEpisode(
        [...kept, "x"],
        new Map([
          ["b", "ep-1"],
          ["c", "ep-1"],
          ["a", "ep-2"],
        ]),
      ),
    ).toEqual({ "ep-1": 2 })
  })
})

describe("rankLines", () => {
  const line = (id: string) => ({ id })

  it("puts phrase matches first, then whole-word lines, then the rest, each in line order", () => {
    expect(
      rankLines({
        phrase: [line("d")],
        lines: [line("a"), line("b"), line("c"), line("d"), line("e")],
        whole: new Set(["c", "d", "e"]),
      }).map(item => item.id),
    ).toEqual(["d", "c", "e", "a", "b"])
  })

  it("keeps line order when every line is whole", () => {
    expect(rankLines({ phrase: [], lines: [line("b"), line("a")], whole: null }).map(item => item.id)).toEqual([
      "b",
      "a",
    ])
  })
})

describe("queryWords", () => {
  it("splits on whitespace and drops punctuation-only words", () => {
    expect(queryWords("  the  zzqx - ")).toEqual(["the", "zzqx"])
  })
})

describe("startsWithWord", () => {
  const data = { content: "We’re all Humans, and the thermostat broke.", locations: [2] }

  it("accepts a matched word that extends the typed word", () => {
    expect(startsWithWord(data, "hum")).toBe(true)
    expect(startsWithWord(data, "HUMANS")).toBe(true)
  })

  it("rejects a matched word that is only a prefix of the typed word", () => {
    expect(startsWithWord({ ...data, locations: [4] }, "thermostat")).toBe(false)
  })

  it("ignores apostrophes and case", () => {
    expect(startsWithWord({ ...data, locations: [0] }, "were")).toBe(true)
    expect(startsWithWord({ ...data, locations: [0] }, "we're")).toBe(true)
  })

  it("is false with no locations", () => {
    expect(startsWithWord({ ...data, locations: [] }, "hum")).toBe(false)
  })
})
