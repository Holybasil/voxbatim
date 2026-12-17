import { describe, expect, it } from "vitest"

import { type Channel, type EpisodeListEntry, groupByChannel } from "./channels"
import {
  SENTENCE_ONLY_LIMIT,
  buildExpressionIndex,
  buildLibraryIndex,
  highlightRanges,
  queryTerms,
  searchExpressions,
  searchLibrary,
} from "./site-search"
import type { Unit } from "./units-store"

const episode = (slug: string, name: string, publisher = "Lenny's Podcast"): EpisodeListEntry => ({
  slug,
  name,
  publisher,
  channelSlug: publisher.toLowerCase().replace(/[^a-z]+/g, "-"),
  imageURL: `/podcast-folder/${slug}/index.jpg`,
})

const list: EpisodeListEntry[] = [
  episode("quick-thinks", "Quick Thinks: How to Prepare, Stand Out, and Ace Your Interview", "Think Fast Talk Smart"),
  episode("bot", "Think Outside the Bot: Communicate More Effectively With AI", "Think Fast Talk Smart"),
  episode("black-box", "Inside the black box of AI: How AI models actually think"),
  episode("openai-straight", "OpenAI's head of product on shipping"),
  episode("openai-curly", "Inside OpenAI’s research culture"),
  episode("hobbies", "Why having hobbies is so important", "The Psychology of your 20s"),
]
const channels: Channel[] = groupByChannel(list)
const library = buildLibraryIndex(list, channels)

let nextId = 0
const unit = (over: Partial<Unit> & { lemma?: string; senseZh?: string }): Unit => {
  const { lemma, senseZh, ...rest } = over
  nextId += 1
  return {
    id: `u${nextId}`,
    kind: "selection",
    slug: "quick-thinks",
    selectedText: "think on your feet",
    sentenceText: "The more you practice, the easier it gets to think on your feet.",
    sentenceZh: null,
    enrich:
      lemma || senseZh
        ? {
            lemmaKey: lemma ?? "",
            lemmaDisplay: lemma ?? "",
            pos: "",
            lexicalType: "",
            senseZh: senseZh ?? "",
            searchPatterns: [],
          }
        : null,
    senseNo: 1,
    sensePending: false,
    contentSource: "mentor",
    contentUpdatedAt: "2026-11-01T00:00:00Z",
    createdAt: "2026-11-01T00:00:00Z",
    updatedAt: "2026-11-01T00:00:00Z",
    ...rest,
  }
}

describe("searchLibrary", () => {
  it("finds an episode by a few letters of its name, case-insensitively", () => {
    expect(searchLibrary(library, "INTERV").episodes.map(hit => hit.item.slug)).toEqual(["quick-thinks"])
  })

  it("matches straight and curly apostrophes alike, whichever the keyboard typed", () => {
    const curly = searchLibrary(library, "OpenAI’s").episodes.map(hit => hit.item.slug)
    const straight = searchLibrary(library, "OpenAI's").episodes.map(hit => hit.item.slug)
    expect(curly.sort()).toEqual(["openai-curly", "openai-straight"])
    expect(straight.sort()).toEqual(curly)
  })

  it("finds a channel by its name", () => {
    expect(searchLibrary(library, "psychology").channels.map(hit => hit.item.publisher)).toEqual([
      "The Psychology of your 20s",
    ])
  })

  it("puts names that start with the query first", () => {
    const slugs = searchLibrary(library, "think").episodes.map(hit => hit.item.slug)
    expect(slugs[0]).toBe("bot")
    expect(slugs).toEqual(expect.arrayContaining(["quick-thinks", "black-box"]))
  })

  it("tolerates a typo in a longer word", () => {
    expect(searchLibrary(library, "interveiw").episodes.map(hit => hit.item.slug)).toEqual(["quick-thinks"])
  })

  it("returns every match for one letter, leaving the preview cut to the panel", () => {
    expect(searchLibrary(library, "i").episodes.length).toBeGreaterThan(3)
  })

  it("returns nothing for an empty query rather than everything", () => {
    expect(searchLibrary(library, "")).toEqual({ episodes: [], channels: [] })
    expect(searchLibrary(library, "   ")).toEqual({ episodes: [], channels: [] })
  })

  it("returns nothing when nothing matches", () => {
    expect(searchLibrary(library, "zzzz")).toEqual({ episodes: [], channels: [] })
  })

  it("marks only the typed part of a prefix match", () => {
    const hit = searchLibrary(library, "think").episodes.find(h => h.item.slug === "quick-thinks")!
    expect(hit.ranges.map(([a, b]) => hit.item.name.slice(a, b))).toEqual(["Think"])
  })
})

describe("searchExpressions", () => {
  it("finds a saved expression by a word of what was selected, with its sentence", () => {
    const saved = unit({ selectedText: "shift perception", sentenceText: "It made it harder to shift perception." })
    const [hit] = searchExpressions(buildExpressionIndex([saved]), "percep")
    expect(hit.unit.id).toBe(saved.id)
    expect(hit.sentence).toBe(saved.sentenceText)
    expect(hit.titleRanges.map(([a, b]) => hit.title.slice(a, b))).toEqual(["percep"])
  })

  it("finds one by its lemma", () => {
    const saved = unit({ selectedText: "took off", lemma: "take off" })
    expect(searchExpressions(buildExpressionIndex([saved]), "take").map(hit => hit.unit.id)).toEqual([saved.id])
  })

  it("finds one by its sense after the English matches, when senses are written in the Latin alphabet", () => {
    const english = unit({ selectedText: "real deal" })
    const spanish = unit({ selectedText: "bona fide", senseZh: "real, auténtico" })
    const index = buildExpressionIndex([spanish, english])
    expect(searchExpressions(index, "real", true).map(hit => hit.unit.id)).toEqual([english.id, spanish.id])
    expect(searchExpressions(index, "real", false).map(hit => hit.unit.id)).toEqual([english.id])
  })

  it("finds one by its Chinese sense", () => {
    const saved = unit({ selectedText: "think on your feet", senseZh: "临场应变" })
    const other = unit({ selectedText: "overthink", senseZh: "想太多" })
    const [hit, ...rest] = searchExpressions(buildExpressionIndex([saved, other]), "应变")
    expect(rest).toEqual([])
    expect(hit.unit.id).toBe(saved.id)
    expect(hit.senseRanges.map(([a, b]) => hit.sense.slice(a, b))).toEqual(["应变"])
  })

  it("keeps only the newest few when a word matched nothing but the sentence", () => {
    const units = Array.from({ length: SENTENCE_ONLY_LIMIT + 3 }, (_, i) =>
      unit({
        selectedText: `phrase ${i}`,
        sentenceText: `A sentence about brand number ${i}.`,
        createdAt: `2026-11-${String(10 + i).padStart(2, "0")}T00:00:00Z`,
      }),
    )
    const hits = searchExpressions(buildExpressionIndex(units), "brand")
    expect(hits).toHaveLength(SENTENCE_ONLY_LIMIT)
    expect(hits.map(hit => hit.unit.selectedText)).toEqual(["phrase 7", "phrase 6", "phrase 5", "phrase 4", "phrase 3"])
  })

  it("lists direct matches before sentence-only ones", () => {
    const sentenceOnly = unit({ selectedText: "kleenex", sentenceText: "We are the brand everyone knows." })
    const direct = unit({ selectedText: "on brand", sentenceText: "Stay on message." })
    const hits = searchExpressions(buildExpressionIndex([sentenceOnly, direct]), "brand")
    expect(hits.map(hit => hit.unit.id)).toEqual([direct.id, sentenceOnly.id])
  })

  it("returns nothing for an empty query", () => {
    expect(searchExpressions(buildExpressionIndex([unit({})]), "  ")).toEqual([])
  })
})

describe("queryTerms", () => {
  it("drops one-letter fragments next to real words, so an apostrophe's s marks nothing", () => {
    expect(queryTerms("OpenAI’s")).toEqual(["openai"])
    expect(queryTerms("t")).toEqual(["t"])
  })
})

describe("highlightRanges", () => {
  it("marks a fuzzy match as the whole word", () => {
    const text = "How to Ace Your Interview"
    const ranges = highlightRanges(text, ["interveiw"], ["interview"])
    expect(ranges.map(([a, b]) => text.slice(a, b))).toEqual(["Interview"])
  })
})
