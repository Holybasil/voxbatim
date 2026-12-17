import { describe, expect, it } from "vitest"

import { dayIsEmpty, statsListens } from "./records"
import {
  briefListens,
  buildCalendar,
  countShadowed,
  dayEpisodes,
  learnedSeries,
  mondayOf,
  parseDayNote,
  parseWeek,
  plural,
  weekDays,
} from "./records-build"

describe("dayEpisodes", () => {
  it("puts finished episodes first, newest first, then listened ones by time listened", () => {
    expect(
      dayEpisodes(
        [
          { slug: "a", at: "2026-11-23T02:00:00Z" },
          { slug: "b", at: "2026-11-23T05:00:00Z" },
        ],
        [
          { slug: "c", seconds: 120, last: 1 },
          { slug: "a", seconds: 900, last: 2 },
          { slug: "d", seconds: 600, last: 3 },
        ],
      ),
    ).toEqual([
      { slug: "b", seconds: 0, finished: true },
      { slug: "a", seconds: 900, finished: true },
      { slug: "d", seconds: 600, finished: false },
      { slug: "c", seconds: 120, finished: false },
    ])
  })

  it("drops an episode heard under a minute unless it is the only thing that day", () => {
    expect(dayEpisodes([], [{ slug: "a", seconds: 30, last: 1 }])).toEqual([])
    expect(
      dayEpisodes(
        [],
        [
          { slug: "a", seconds: 40, last: 1 },
          { slug: "b", seconds: 30, last: 2 },
        ],
      ),
    ).toEqual([{ slug: "a", seconds: 40, finished: false }])
    expect(
      dayEpisodes(
        [],
        [
          { slug: "a", seconds: 70, last: 1 },
          { slug: "b", seconds: 30, last: 2 },
        ],
      ),
    ).toEqual([{ slug: "a", seconds: 70, finished: false }])
  })
})

describe("mondayOf and weekDays", () => {
  it("finds the Monday of a week and lists its seven days", () => {
    expect(mondayOf("2026-11-24")).toBe("2026-11-23")
    expect(mondayOf("2026-11-22")).toBe("2026-11-16")
    expect(mondayOf("2026-11-23")).toBe("2026-11-23")
    expect(weekDays("2026-11-16")).toEqual([
      "2026-11-16",
      "2026-11-17",
      "2026-11-18",
      "2026-11-19",
      "2026-11-20",
      "2026-11-21",
      "2026-11-22",
    ])
  })
})

const noRows = {
  listening: [],
  completions: [],
  review: [],
  saved: [],
  explained: [],
  asked: [],
  practised: [],
  shadowed: [],
}

describe("buildCalendar", () => {
  const calendar = buildCalendar({
    listening: [
      { day: "2026-11-23", slug: "a", seconds: 600, last: "2026-11-23T03:00:00Z" },
      { day: "2026-11-22", slug: "b", seconds: 20, last: "2026-11-22T03:00:00Z" },
    ],
    completions: [{ day: "2026-11-23", slug: "a", at: "2026-11-23T04:00:00Z" }],
    review: [
      { day: "2026-11-23", reviewed: 12, learned: 1 },
      { day: "2026-11-20", reviewed: 25, learned: 0 },
    ],
    saved: [{ day: "2026-11-19", count: 2 }],
    explained: [{ day: "2026-11-19", count: 3 }],
    asked: [{ day: "2026-11-18", count: 1 }],
    practised: [{ day: "2026-11-17", count: 4 }],
    shadowed: [
      { day: "2026-11-16", slug: "a", sentence: "One line." },
      { day: "2026-11-16", slug: "a", sentence: "Another line." },
    ],
  })

  it("keeps one entry per day that had anything", () => {
    expect(Object.keys(calendar.days).sort()).toEqual([
      "2026-11-16",
      "2026-11-17",
      "2026-11-18",
      "2026-11-19",
      "2026-11-20",
      "2026-11-22",
      "2026-11-23",
    ])
    expect(calendar.days["2026-11-23"]).toEqual({
      episodes: [{ slug: "a", seconds: 600, finished: true }],
      listenedSeconds: 600,
      reviewed: 12,
      learned: 1,
      saved: 0,
      explained: 0,
      asked: 0,
      practised: 0,
      shadowed: 0,
    })
    expect(calendar.days["2026-11-16"]).toMatchObject({ shadowed: 2, listenedSeconds: 0, reviewed: 0 })
    expect(calendar.days["2026-11-19"]).toMatchObject({ saved: 2, explained: 3, reviewed: 0, listenedSeconds: 0 })
  })

  it("adds up each week under its Monday", () => {
    expect(calendar.weeks).toEqual({
      "2026-11-23": { listenedSeconds: 600, reviewed: 12, learned: 1 },
      "2026-11-16": { listenedSeconds: 20, reviewed: 25, learned: 0 },
    })
  })
})

describe("countShadowed", () => {
  const rows = [
    { day: "2026-11-23", slug: "a", sentence: "Same line." },
    { day: "2026-11-24", slug: "a", sentence: "Same line." },
    { day: "2026-11-24", slug: "b", sentence: "Same line." },
  ]

  it("counts a line read on two days once for the week and once on each day", () => {
    expect(countShadowed(rows)).toBe(2)
    expect(countShadowed(rows.filter(row => row.day === "2026-11-23"))).toBe(1)
    expect(countShadowed(rows.filter(row => row.day === "2026-11-24"))).toBe(2)
    expect(buildCalendar({ ...noRows, shadowed: rows }).days["2026-11-24"].shadowed).toBe(2)
  })
})

describe("parseDayNote", () => {
  it("reads the nightly record's comment, leaving out the episode picks older records hold", () => {
    expect(
      parseDayNote({
        version: 1,
        day: "2026-11-23",
        empty: false,
        comment: ["第一段", "第二段"],
        listen: [{ slug: "a", reason: "理由" }],
      }),
    ).toEqual({
      empty: false,
      comment: ["第一段", "第二段"],
      lead: null,
      sections: null,
      next: null,
    })
  })

  it("reads a day in sections with a next step, dropping a section with no rows and a next step that names no list", () => {
    const row = { ref: "pick up#1", title: "pick up", label: "Saved · missed in review", zh: "你写成了拿起。" }
    const note = parseDayNote({
      version: 3,
      empty: false,
      comment: null,
      lead: "今天你把一个老问题想通了。",
      sections: {
        remember: { text: "这句是今天的收获。", rows: [row, { ref: "x", zh: "" }] },
        gotIt: { rows: [] },
        comeBack: null,
      },
      next: {
        textZh: "明天先练它。",
        from: "list",
        overviewId: "ov",
        item: { kind: "expression", profileId: "p1", expression: "pick up", weakness: "literal" },
        label: "Literal interpretation",
        zh: "上周的清单里有它。",
      },
    })
    expect(note?.sections).toEqual({
      remember: {
        text: "这句是今天的收获。",
        rows: [{ title: "pick up", label: "Saved · missed in review", zh: "你写成了拿起。" }],
      },
      gotIt: null,
      comeBack: null,
    })
    expect(note?.lead).toBe("今天你把一个老问题想通了。")
    expect(note?.next).toEqual({
      text: "明天先练它。",
      from: "list",
      overviewId: "ov",
      item: { kind: "expression", profileId: "p1", expression: "pick up", weakness: "literal" },
      label: "Literal interpretation",
      zh: "上周的清单里有它。",
    })
    const off = {
      textZh: "留意 curious。",
      from: "off",
      overviewId: null,
      item: { kind: "shadow", word: "curious" },
      label: "Worth noticing",
      zh: null,
    }
    expect(parseDayNote({ version: 3, next: off })?.next).toMatchObject({
      from: "off",
      item: { kind: "shadow", word: "curious" },
    })
    expect(parseDayNote({ version: 3, next: { ...off, from: "list" } })?.next).toBeNull()
    expect(parseDayNote({ version: 3, sections: { remember: { rows: [] } } })?.sections).toBeNull()
  })

  it("reads an empty day and refuses what is not a record", () => {
    expect(parseDayNote({ empty: true, comment: null })).toEqual({
      empty: true,
      comment: null,
      lead: null,
      sections: null,
      next: null,
    })
    expect(parseDayNote(null)).toBeNull()
    expect(parseDayNote("x")).toBeNull()
  })
})

describe("parseWeek", () => {
  it("reads the week an overview covers, and nothing from an older overview", () => {
    expect(parseWeek({ week: { start: "2026-11-16", end: "2026-11-22" } })).toEqual({
      start: "2026-11-16",
      end: "2026-11-22",
    })
    expect(parseWeek({ summary: ["x"] })).toBeNull()
    expect(parseWeek({ week: { start: "nope", end: "2026-11-22" } })).toBeNull()
  })
})

describe("dayIsEmpty", () => {
  const nothing = {
    episodes: [],
    listenedSeconds: 0,
    reviewed: 0,
    learned: 0,
    saved: 0,
    explained: 0,
    asked: 0,
    practised: 0,
    shadowed: 0,
  }

  it("counts what the nightly job counts: follow-ups, practice, shadowing and a finished episode too", () => {
    expect(dayIsEmpty(nothing)).toBe(true)
    expect(dayIsEmpty({ ...nothing, asked: 1 })).toBe(false)
    expect(dayIsEmpty({ ...nothing, practised: 2 })).toBe(false)
    expect(dayIsEmpty({ ...nothing, shadowed: 1 })).toBe(false)
    expect(dayIsEmpty({ ...nothing, episodes: [{ slug: "a", seconds: 0, finished: true }] })).toBe(false)
    expect(dayIsEmpty({ ...nothing, listenedSeconds: 12 })).toBe(false)
  })
})

describe("briefListens", () => {
  it("lists what the episode rows left out, longest first, rounded", () => {
    expect(
      briefListens(
        [{ slug: "a", seconds: 190, finished: false }],
        [
          { slug: "a", seconds: 190.4, last: 1 },
          { slug: "c", seconds: 5.6, last: 3 },
          { slug: "b", seconds: 45.2, last: 2 },
        ],
      ),
    ).toEqual([
      { slug: "b", seconds: 45, finished: false },
      { slug: "c", seconds: 6, finished: false },
    ])
  })
})

describe("statsListens", () => {
  it("folds every unfinished episode under a minute, the day's only one included", () => {
    expect(
      statsListens(
        [
          { slug: "f", seconds: 20, finished: true },
          { slug: "a", seconds: 190, finished: false },
        ],
        [{ slug: "b", seconds: 45, finished: false }],
      ),
    ).toEqual({
      listed: [
        { slug: "f", seconds: 20, finished: true },
        { slug: "a", seconds: 190, finished: false },
      ],
      brief: [{ slug: "b", seconds: 45, finished: false }],
    })
    expect(
      statsListens([{ slug: "a", seconds: 40, finished: false }], [{ slug: "b", seconds: 50, finished: false }]),
    ).toEqual({
      listed: [],
      brief: [
        { slug: "b", seconds: 50, finished: false },
        { slug: "a", seconds: 40, finished: false },
      ],
    })
  })
})

describe("learnedSeries", () => {
  const firstDays = ["2026-11-20", ...Array(10).fill("2026-11-25"), ...Array(7).fill("2026-12-02")]

  it("adds up the expressions learned for the first time, week by week", () => {
    expect(learnedSeries(firstDays, "2026-11-20", "2026-11-30")).toEqual([
      { start: "2026-11-16", total: 1 },
      { start: "2026-11-23", total: 11 },
      { start: "2026-11-30", total: 18 },
    ])
  })

  it("stops at the week shown", () => {
    expect(learnedSeries(firstDays, "2026-11-20", "2026-11-23")).toEqual([
      { start: "2026-11-16", total: 1 },
      { start: "2026-11-23", total: 11 },
    ])
  })

  it("draws nothing with under two weeks of data", () => {
    expect(learnedSeries(firstDays, "2026-11-20", "2026-11-16")).toBeNull()
    expect(learnedSeries([], null, "2026-11-30")).toBeNull()
    expect(learnedSeries([], "2026-12-03", "2026-11-30")).toBeNull()
  })

  it("keeps the last eight weeks, counting what came before them", () => {
    const series = learnedSeries(["2026-09-02", "2026-11-04"], "2026-09-02", "2026-11-09")
    expect(series).toHaveLength(8)
    expect(series?.[0]).toEqual({ start: "2026-09-21", total: 1 })
    expect(series?.at(-1)).toEqual({ start: "2026-11-09", total: 2 })
  })
})

describe("plural", () => {
  it("names one thing in the singular and any other count in the plural", () => {
    expect(plural(0, "episode")).toBe("episodes")
    expect(plural(1, "episode")).toBe("episode")
    expect(plural(3, "line")).toBe("lines")
  })
})
