import { describe, expect, it } from "vitest"

import { pageBlock, pageSummary } from "./mentor-page-context"
import { recordsPage, reviewed } from "./mentor-records-page"
import type { RecordsDay, RecordsWeek } from "./records"

const NAMES = new Map([
  ["ep-a", "Inside the black box"],
  ["ep-b", "Google Cooked"],
])
const translationOf = (slug: string, text: string) =>
  slug === "ep-b" && text === "He went off on me." ? "他冲我发火。" : null
const nameOf = (slug: string) => NAMES.get(slug) ?? slug

const REVIEW = {
  sessionId: "2026-11-29",
  fresh: [{ lemmaKey: "go off", senseNo: 1, expression: "go off on sth", senseZh: "大发雷霆", right: false }],
  reviewed: [
    { lemmaKey: "rule of thumb", senseNo: 0, expression: "rule of thumb", senseZh: null, right: true },
    { lemmaKey: "lean in", senseNo: 0, expression: "lean in", senseZh: "全力投入", right: false },
  ],
  learnedFresh: 0,
  learnedReviewed: 1,
}

const DAY: RecordsDay = {
  day: "2026-11-29",
  empty: false,
  listenedSeconds: 1830,
  episodes: [
    { slug: "ep-a", seconds: 1500, finished: true },
    { slug: "ep-b", seconds: 330, finished: false },
  ],
  review: REVIEW,
  saved: [{ id: "u1", expression: "go off on sth", senseZh: "大发雷霆", slug: "ep-a", lemmaKey: "go off on" }],
  explained: [{ slug: "ep-b", sentenceText: "He went off on me.", marks: ["went off on"] }],
  shadowed: 4,
  note: {
    id: "n1",
    seen: true,
    comment: ["今天听得很专注。"],
    lead: null,
    sections: null,
    next: null,
    list: null,
  },
  sessionSummary: { overview_zh: "复习了 3 个，错了 2 个。", weak: [] },
}

const WEEK: RecordsWeek = {
  start: "2026-11-23",
  end: "2026-11-29",
  practisedDays: 3,
  listenedSeconds: 7200,
  episodes: [{ slug: "ep-a", seconds: 7200, finished: true }],
  reviewed: 3,
  learned: 1,
  review: REVIEW,
  saved: 1,
  explained: 1,
  shadowed: 6,
  note: {
    id: "w1",
    seen: false,
    overviewId: "o1",
    period: "2026-11-23",
    summary: ["这周复习稳定。"],
    review: null,
    learned: null,
    practise: [
      {
        kind: "expression",
        profileId: "p1",
        expression: "go off on sth",
        tier: null,
        reasons: [],
        weakness: null,
        done: false,
      },
      { kind: "pattern", profileId: "p2", note: "介词搭配", memberCount: 2, missedOn: [], done: false },
    ],
    shadow: [
      { word: "candidate", noteZh: "中间的 /dɪ/ 常被吞掉。", kind: "dropped", sound: "dɪ", lines: [], done: false },
      { word: "manager", noteZh: "", kind: "sound", sound: "n", lines: [], done: false },
    ],
  },
}

const GROUPS = [
  {
    expressions: [{ expression: "affect", this_period: "saved" }, { expression: "effect" }],
    notes: ["affect vs effect: 动词"],
  },
]

describe("reviewed", () => {
  it("is the Reviewed part of a day's block, for the review page to share", () => {
    const page = recordsPage({ target: { kind: "day", day: DAY.day }, day: DAY }, nameOf, GROUPS, translationOf)
    expect(reviewed(REVIEW)).toEqual(page.reviewed)
    expect(reviewed(REVIEW)).toEqual({
      missed_on_first_try: ["go off on sth (大发雷霆)", "lean in (全力投入)"],
      right_on_first_try: ["rule of thumb"],
      learned: 1,
    })
  })
})

describe("recordsPage", () => {
  it("puts everything a day's four tabs show into one block", () => {
    const page = recordsPage({ target: { kind: "day", day: DAY.day }, day: DAY }, nameOf, GROUPS, translationOf)
    expect(page.period).toEqual({ day: "2026-11-29" })
    expect(page.listened_minutes).toBe(31)
    expect(page.episodes).toEqual([
      { episode: "Inside the black box", minutes: 25, finished: true },
      { episode: "Google Cooked", minutes: 6, finished: false },
    ])
    expect(page.reviewed).toEqual({
      missed_on_first_try: ["go off on sth (大发雷霆)", "lean in (全力投入)"],
      right_on_first_try: ["rule of thumb"],
      learned: 1,
    })
    expect(page.saved).toEqual([
      { expression: "go off on sth", meaning_zh: "大发雷霆", episode: "Inside the black box" },
    ])
    expect(page.explained).toEqual([
      { episode: "Google Cooked", line: "He went off on me.", translation: "他冲我发火。", marked: ["went off on"] },
    ])
    expect(page.summary).toEqual(["今天听得很专注。"])
    expect(page.review_summary).toBe("复习了 3 个，错了 2 个。")
    expect(page).not.toHaveProperty("listen_next")
    expect(page.lines_shadowed).toBe(4)
    expect(page.easy_to_mix_up).toBe(GROUPS)
  })

  it("hands over a quiet day's opening even with no section", () => {
    const page = recordsPage(
      {
        target: { kind: "day", day: DAY.day },
        day: { ...DAY, note: { ...DAY.note!, comment: null, lead: "今天只听了一集。", sections: null, next: null } },
      },
      nameOf,
      [],
      translationOf,
    )
    expect(page.notes).toEqual({ opening: "今天只听了一集。" })
  })

  it("hands over a day's sections and next step", () => {
    const row = { title: "pull off", label: "Missed in review", zh: "又理解成了推开。" }
    const page = recordsPage(
      {
        target: { kind: "day", day: DAY.day },
        day: {
          ...DAY,
          note: {
            ...DAY.note!,
            comment: null,
            lead: "今天你在 pull off 上又绊了一下。",
            sections: {
              remember: null,
              gotIt: null,
              comeBack: { text: "这几个还要再碰一碰。", rows: [row] },
            },
            next: {
              text: "先练 pull off。",
              from: "list",
              overviewId: "o1",
              item: { kind: "expression", profileId: "p1", expression: "pull off", weakness: "literal" },
              label: "Literal interpretation",
              zh: null,
            },
          },
        },
      },
      nameOf,
      [],
      translationOf,
    )
    expect(page.notes).toEqual({
      opening: "今天你在 pull off 上又绊了一下。",
      come_back_to_these: {
        said: "这几个还要再碰一碰。",
        rows: ["pull off · Missed in review: 又理解成了推开。"],
      },
    })
    expect(page.next_step).toEqual({
      said: "先练 pull off。",
      item: "pull off",
      label: "Literal interpretation",
      why: null,
      on_last_weeks_list: true,
    })
  })

  it("leaves the summary empty on a day without a note", () => {
    const page = recordsPage(
      { target: { kind: "day", day: DAY.day }, day: { ...DAY, note: null, sessionSummary: null } },
      nameOf,
      [],
      translationOf,
    )
    expect(page.summary).toBeNull()
    expect(page.review_summary).toBeNull()
  })

  it("puts a week's summary, practice and saved list into its block", () => {
    const saved = [{ id: "u2", expression: "lean in", senseZh: null, slug: "ep-gone", lemmaKey: "lean in" }]
    const page = recordsPage(
      { target: { kind: "week", start: WEEK.start }, week: WEEK, saved },
      nameOf,
      GROUPS,
      translationOf,
    )
    expect(page.period).toEqual({ week_from: "2026-11-23", week_to: "2026-11-29" })
    expect(page.practised_days).toBe(3)
    expect(page.lines_shadowed).toBe(6)
    expect(page.listened_minutes).toBe(120)
    expect(page.saved).toEqual([{ expression: "lean in", meaning_zh: null, episode: "ep-gone" }])
    expect(page.summary).toEqual(["这周复习稳定。"])
    expect(page.practise_next).toEqual(["go off on sth", "介词搭配"])
    expect(page.shadowing_next).toEqual([
      { word: "candidate", note: "中间的 /dɪ/ 常被吞掉。" },
      { word: "manager", note: "The “n” is unclear" },
    ])
    expect(page.explained).toBeUndefined()
  })

  it("is summed up in one line and sent as JSON with the Records page named", () => {
    const records = recordsPage({ target: { kind: "day", day: DAY.day }, day: DAY }, nameOf, GROUPS, translationOf)
    expect(pageSummary({ kind: "records", records })).toBe("Records for 2026-11-29")
    const week = recordsPage(
      { target: { kind: "week", start: WEEK.start }, week: WEEK, saved: [] },
      nameOf,
      [],
      translationOf,
    )
    expect(pageSummary({ kind: "records", records: week })).toBe("Records for the week of 2026-11-23")
    const data = JSON.parse(pageBlock({ kind: "records", records }).slice(7, -8))
    expect(data.where).toMatch(/Records page/)
    expect(data.reviewed.missed_on_first_try).toContain("lean in (全力投入)")
  })
})
