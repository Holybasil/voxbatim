import { describe, expect, it } from "vitest"

import tiersCases from "../../shared/tiers-cases.json"
import unseenCases from "../../shared/unseen-cases.json"
import { unseenCount } from "../../shared/unseen.ts"
import {
  type BubbleInputs,
  bubbleIds,
  bubbleOf,
  bubblePageOf,
  bubbleSectionOf,
  bubbleText,
  formatMissedOn,
  formatPeriod,
  liveTiers,
  parseGoal,
  parseOverviewBody,
  practiseRows,
  shadowPhrase,
} from "./mentor-overview"
import { latestNotes } from "./records-build"
import { tierOf } from "./review-history"
import { cardKey } from "./review-plan"

describe("unseenCount (shared/unseen-cases.json)", () => {
  it.each(unseenCases)("$name", ({ day, week, count }) => {
    const { latestDay, latestWeek } = latestNotes(day ?? undefined, week ?? undefined)
    expect(unseenCount({ day: latestDay, week: latestWeek })).toBe(count)
  })
})

describe("shared/tiers-cases.json", () => {
  it.each(tiersCases.tierOf)("$intervalDays days is $tier", ({ intervalDays, tier }) => {
    expect(tierOf(intervalDays)).toBe(tier)
  })

  it.each(tiersCases.liveTiers)("liveTiers $name", ({ cards, units, tiers }) => {
    expect(liveTiers(cards, units)).toEqual(new Map(tiers.map(row => [cardKey(row.lemmaKey, row.senseNo), row.tier])))
  })
})

describe("bubbleSectionOf", () => {
  it("counts every Records address as one section", () => {
    const records = [
      "/records",
      "/records/2026-12-13/summary",
      "/records/2026-12-12/saved",
      "/records/week/2026-12-07/summary",
      "/records/week/2026-12-07/reviewed/",
    ].map(bubbleSectionOf)
    expect(new Set(records).size).toBe(1)
  })

  it("counts every other address as its own section", () => {
    const others = ["/", "/episodes", "/review", "/podcasts/a", "/podcasts/b", "/channels/c"].map(bubbleSectionOf)
    expect(new Set(others).size).toBe(6)
    expect(bubbleSectionOf("/episodes/")).toBe(bubbleSectionOf("/episodes"))
    expect(bubbleSectionOf("/records/2026-12-13/summary")).not.toBe(bubbleSectionOf("/review"))
  })
})

describe("bubbleOf", () => {
  const day = { id: "d", period: "2026-11-23", empty: false, seen: false }
  const week = { id: "w", start: "2026-11-16", end: "2026-11-22", seen: false }
  const seen = { hasGoal: true, day: { ...day, seen: true }, week: { ...week, seen: true } }
  const today = "2026-11-24"
  const lastWeek = "2026-11-16"
  const none: BubbleInputs = {
    answer: seen,
    review: { planned: true, done: 0, left: 0 },
    practise: null,
    continuing: null,
    page: "other",
    here: null,
    reading: false,
    today,
  }
  const all: BubbleInputs = {
    answer: { hasGoal: false, day, week: null },
    review: { planned: true, done: 0, left: 12 },
    practise: { start: lastWeek, left: 3 },
    continuing: { slug: "half", name: "Half heard" },
    page: "other",
    here: null,
    reading: false,
    today,
  }
  const pick = (inputs: Partial<BubbleInputs>, dismissed: string[] = []) =>
    bubbleOf({ ...none, ...inputs }, new Set(dismissed))

  it("points at an unseen daily record first, then an unseen weekly summary, then the goal", () => {
    expect(pick({ answer: { hasGoal: false, day, week: null } })).toEqual({
      kind: "day",
      id: "d",
      period: "2026-11-23",
      empty: false,
    })
    expect(pick({ answer: { hasGoal: false, day: { ...day, seen: true }, week } })).toEqual({
      kind: "week",
      id: "w",
      start: "2026-11-16",
    })
    expect(pick({ answer: { ...seen, hasGoal: false } })).toEqual({ kind: "goal" })
  })

  it("orders new records, review, goal, practice, then the episode half heard", () => {
    const dismissed: string[] = []
    const order: (string | null)[] = []
    for (let i = 0; i < 6; i++) {
      const bubble = bubbleOf(all, new Set(dismissed))
      order.push(bubble?.kind ?? null)
      if (bubble) dismissed.push(...bubbleIds(bubble))
    }
    expect(order).toEqual(["day", "review", "goal", "practise", "continue", null])
  })

  it("asks for today's review, unstarted or part way, until none is left", () => {
    expect(pick({ review: { planned: true, done: 0, left: 12 } })).toEqual({
      kind: "review",
      day: today,
      left: 12,
      started: false,
    })
    expect(pick({ review: { planned: true, done: 20, left: 5 } })).toMatchObject({ kind: "review", started: true })
    expect(pick({ review: { planned: true, done: 25, left: 0 } })).toBeNull()
    expect(pick({ review: { planned: false, done: 0, left: 0 } })).toBeNull()
    expect(pick({ review: null })).toBeNull()
  })

  it("offers only the goal on an episode page", () => {
    expect(pick({ ...all, page: "episode" })).toEqual({ kind: "goal" })
    expect(pick({ ...all, answer: { ...seen, day }, page: "episode" })).toBeNull()
  })

  it("stays quiet on /review while questions are left, and after them offers only records or the goal", () => {
    expect(pick({ ...all, page: "review" })).toBeNull()
    const done = { ...all, review: { planned: true, done: 12, left: 0 }, page: "review" as const }
    expect(pick(done)).toMatchObject({ kind: "day" })
    expect(pick(done, ["d"])).toEqual({ kind: "goal" })
    expect(pick(done, ["d", "goal"])).toBeNull()
  })

  it("leaves the half-heard episode to the home page's Continue shelf", () => {
    const continuing = { slug: "half", name: "Half heard" }
    expect(pick({ continuing })).toEqual({ kind: "continue", slug: "half", name: "Half heard" })
    expect(pick({ continuing, page: "home" })).toBeNull()
  })

  it("leaves last week's practice to that week's own page, which lists it", () => {
    const practise = { start: lastWeek, left: 3 }
    const continuing = { slug: "half", name: "Half heard" }
    expect(pick({ practise })).toEqual({ kind: "practise", start: lastWeek, left: 3 })
    expect(pick({ practise, page: "practise-week" })).toBeNull()
    expect(pick({ practise, continuing, page: "practise-week" })).toBeNull()
    expect(pick({ practise: { start: lastWeek, left: 0 }, continuing, page: "practise-week" })).toMatchObject({
      kind: "continue",
    })
  })

  it("counts practice only from last week's summary, and only while some is left", () => {
    expect(pick({ practise: { start: "2026-11-09", left: 3 } })).toBeNull()
    expect(pick({ practise: { start: lastWeek, left: 0 } })).toBeNull()
  })

  it("skips one dismissed on this visit and moves to the next", () => {
    expect(pick({ answer: { ...seen, day, week } }, ["d"])).toMatchObject({ kind: "week" })
    expect(pick({ answer: { hasGoal: false, day, week: null } }, ["d", "goal"])).toBeNull()
    expect(pick({ ...all, answer: seen }, [`review:${today}`])).toMatchObject({ kind: "practise" })
  })

  it("offers both recaps at once while neither was seen, and only the other after one is", () => {
    expect(pick({ answer: { hasGoal: true, day, week } })).toEqual({
      kind: "both",
      day: { id: "d", period: "2026-11-23" },
      week: { id: "w", start: "2026-11-16" },
    })
    expect(pick({ answer: { hasGoal: true, day: { ...day, empty: true }, week } })).toMatchObject({ kind: "day" })
    expect(pick({ answer: { hasGoal: true, day, week } }, ["w"])).toMatchObject({ kind: "day" })
  })

  it("never points at the record already on screen", () => {
    const here = { kind: "day", day: "2026-11-23" } as const
    expect(pick({ answer: { hasGoal: true, day, week: null }, here })).toBeNull()
    expect(pick({ answer: { hasGoal: true, day: { ...day, empty: true }, week: null }, here })).toBeNull()
    expect(pick({ answer: { hasGoal: true, day, week }, here })).toEqual({ kind: "week", id: "w", start: "2026-11-16" })
    expect(pick({ answer: { hasGoal: true, day, week }, here: { kind: "week", start: "2026-11-16" } })).toEqual({
      kind: "day",
      id: "d",
      period: "2026-11-23",
      empty: false,
    })
    expect(pick({ ...all, here })).toMatchObject({ kind: "review" })
  })

  it("while a new record is being read, offers only the other new record", () => {
    const here = { kind: "day", day: "2026-11-23" } as const
    expect(pick({ ...all, here, reading: true })).toBeNull()
    expect(pick({ ...all, answer: { hasGoal: false, day, week }, here, reading: true })).toEqual({
      kind: "week",
      id: "w",
      start: "2026-11-16",
    })
    const onWeek = { kind: "week", start: lastWeek } as const
    expect(pick({ ...all, answer: seen, page: "practise-week", here: onWeek, reading: true })).toBeNull()
    expect(pick({ ...all, answer: seen, here, reading: true })).toBeNull()
  })

  it("waits until every source has answered", () => {
    expect(bubbleOf({ ...all, answer: undefined }, new Set())).toBeNull()
    expect(bubbleOf({ ...all, review: undefined }, new Set())).toBeNull()
    expect(bubbleOf({ ...all, practise: undefined }, new Set())).toBeNull()
    expect(bubbleOf({ ...all, continuing: undefined }, new Set())).toBeNull()
  })

  it("goes on without the records when their read failed", () => {
    expect(bubbleOf({ ...all, answer: null }, new Set())).toMatchObject({ kind: "review" })
  })

  it("says nothing when everything is done", () => {
    expect(pick({})).toBeNull()
  })
})

describe("bubblePageOf", () => {
  it("names the pages the bubble treats differently", () => {
    expect(bubblePageOf("/podcasts/some-episode", null)).toBe("episode")
    expect(bubblePageOf("/review", null)).toBe("review")
    expect(bubblePageOf("/", null)).toBe("home")
    expect(bubblePageOf("/records/week/2026-11-16/summary", "2026-11-16")).toBe("practise-week")
    expect(bubblePageOf("/records/week/2026-11-09/summary", "2026-11-16")).toBe("other")
    expect(bubblePageOf("/records/week/2026-11-16/summary", null)).toBe("other")
    expect(bubblePageOf("/episodes", "2026-11-16")).toBe("other")
  })
})

describe("bubbleText", () => {
  it("says yesterday only when the record is for yesterday", () => {
    const record = { kind: "day" as const, id: "d", period: "2026-11-23", empty: false }
    expect(bubbleText(record, "2026-11-24")).toBe("Yesterday’s summary, fresh off the press!")
    expect(bubbleText(record, "2026-11-26")).toBe("I’ve got your Nov\u00a023 summary for you!")
    expect(bubbleText({ ...record, empty: true }, "2026-11-24")).toBe("A quiet day yesterday")
    expect(bubbleText({ ...record, empty: true }, "2026-11-26")).toBe("A quiet Nov\u00a023")
  })

  it("words the weekly summary and the goal", () => {
    expect(bubbleText({ kind: "week", id: "w", start: "2026-11-16" }, "2026-11-24")).toBe(
      "Look how much you learned last week!",
    )
    expect(bubbleText({ kind: "week", id: "w", start: "2026-11-16" }, "2026-11-29")).toBe(
      "Look how much you learned last week!",
    )
    expect(bubbleText({ kind: "week", id: "w", start: "2026-11-16" }, "2026-12-01")).toBe(
      "Look how much you learned the week of Nov 16!",
    )
    expect(bubbleText({ kind: "goal" }, "2026-11-24")).toBe("Set a goal for targeted tutoring.")
  })

  it("offers both recaps in one sentence, whichever day the record is for", () => {
    const both = {
      kind: "both" as const,
      day: { id: "d", period: "2026-11-23" },
      week: { id: "w", start: "2026-11-16" },
    }
    expect(bubbleText(both, "2026-11-24")).toBe("Two summaries for you today. Happy reviewing!")
    expect(bubbleText(both, "2026-11-26")).toBe("Two summaries for you today. Happy reviewing!")
  })

  it("words review, practice and the half-heard episode, with one item in the singular", () => {
    const review = { kind: "review" as const, day: "2026-11-24", left: 12, started: false }
    expect(bubbleText(review, "2026-11-24")).toBe("Your 12 questions for today are ready!")
    expect(bubbleText({ ...review, left: 1 }, "2026-11-24")).toBe("Your question for today is ready!")
    expect(bubbleText({ ...review, left: 5, started: true }, "2026-11-24")).toBe(
      "5 more questions and you’re done for today!",
    )
    expect(bubbleText({ ...review, left: 1, started: true }, "2026-11-24")).toBe(
      "1 more question and you’re done for today!",
    )
    const practise = { kind: "practise" as const, start: "2026-11-16", left: 7 }
    expect(bubbleText(practise, "2026-11-24")).toBe("7 practice items from last week are waiting!")
    expect(bubbleText({ ...practise, left: 1 }, "2026-11-24")).toBe("1 practice item from last week is waiting!")
    expect(bubbleText({ kind: "continue", slug: "s", name: "Why Reddit built it" }, "2026-11-24")).toBe(
      "Pick up Why Reddit built it",
    )
  })
})

describe("bubbleIds", () => {
  it("dismisses both recaps together", () => {
    expect(
      bubbleIds({ kind: "both", day: { id: "d", period: "2026-11-23" }, week: { id: "w", start: "2026-11-16" } }),
    ).toEqual(["d", "w"])
    expect(bubbleIds({ kind: "week", id: "w", start: "2026-11-16" })).toEqual(["w"])
    expect(bubbleIds({ kind: "goal" })).toEqual(["goal"])
  })
})

describe("dates", () => {
  it("writes a period as the bubble does", () => {
    expect(formatPeriod("2026-11-20")).toBe("Nov 20")
  })

  it("names the month once per run of days", () => {
    expect(formatMissedOn(["2026-11-19", "2026-10-31", "2026-11-12", "2026-11-14"])).toBe("Oct 31, Nov 12, 14, 19")
  })
})

describe("practiseRows", () => {
  const names = new Map([
    [cardKey("take up", 1), "take up"],
    [cardKey("i'd argue", 1), "I’d argue"],
  ])
  const tiers = liveTiers(
    [{ lemmaKey: "take up", senseNo: 1, intervalDays: 0, suspended: false }],
    [{ lemmaKey: "take up", senseNo: 1 }],
  )

  it("drops an expression that is no longer saved", () => {
    const rows = practiseRows(
      [
        { profileId: "p1", kind: "expression", lemmaKey: "take up", senseNo: 1, reasons: ["Saved in 3 episodes"] },
        { profileId: "p2", kind: "expression", lemmaKey: "removed", senseNo: 1, reasons: [] },
      ],
      tiers,
      names,
    )
    expect(rows).toEqual([
      {
        profileId: "p1",
        kind: "expression",
        expression: "take up",
        tier: "shaky",
        reasons: ["Saved in 3 episodes"],
        weakness: null,
        done: false,
      },
    ])
  })

  it("marks the rows whose lesson is done", () => {
    const rows = practiseRows(
      [
        { profileId: "p1", kind: "expression", lemmaKey: "take up", senseNo: 1, reasons: [] },
        {
          profileId: "p3",
          kind: "pattern",
          note: "x",
          members: [{ lemmaKey: "i'd argue", senseNo: 1 }],
          missedOn: [],
        },
      ],
      tiers,
      names,
      new Set(["p3"]),
    )
    expect(rows.map(row => [row.profileId, row.done])).toEqual([
      ["p1", false],
      ["p3", true],
    ])
  })

  it("counts only a pattern's members still saved, and drops it when none are", () => {
    const rows = practiseRows(
      [
        {
          profileId: "p3",
          kind: "pattern",
          note: "把缓和语气的说法读成字面意思",
          members: [
            { lemmaKey: "i'd argue", senseNo: 1 },
            { lemmaKey: "removed", senseNo: 1 },
          ],
          missedOn: ["2026-11-12"],
        },
        { profileId: "p4", kind: "pattern", note: "x", members: [{ lemmaKey: "removed", senseNo: 1 }], missedOn: [] },
      ],
      tiers,
      names,
    )
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ profileId: "p3", memberCount: 1 })
  })
})

describe("parsing stored rows", () => {
  it("keeps the well-formed parts of an overview body", () => {
    expect(
      parseOverviewBody({
        summary: ["一段"],
        practise: [{ profileId: "p", kind: "expression", lemmaKey: "a", senseNo: 1, reasons: [] }, { bad: true }],
      }),
    ).toEqual({
      summary: ["一段"],
      review: null,
      practise: [{ profileId: "p", kind: "expression", lemmaKey: "a", senseNo: 1, reasons: [] }],
      shadow: [],
    })
  })

  it("keeps the shadowing words that have a word, a kind and at least one line", () => {
    const line = { slug: "ep", sentence: "Every candidate came in.", zh: "每个候选人都来了。" }
    const body = parseOverviewBody({
      summary: ["一段"],
      shadow: {
        words: [
          {
            word: "candidate",
            noteZh: "中间的 /dɪ/ 常被吞掉。",
            kind: "dropped",
            sound: "dɪ",
            lines: [line, { slug: 1 }],
          },
          { word: "manager", noteZh: "", kind: "sound", sound: "n", lines: [{ ...line, zh: null }] },
          { word: "curious", noteZh: "x", kind: "sound", sound: "i", lines: [] },
          { word: "it", noteZh: "x", kind: "nonsense", sound: "t", lines: [line] },
          { noteZh: "x", kind: "sound", sound: "t", lines: [line] },
        ],
        named: ["candidate"],
      },
    })
    expect(body?.shadow).toEqual([
      { word: "candidate", noteZh: "中间的 /dɪ/ 常被吞掉。", kind: "dropped", sound: "dɪ", lines: [line] },
      { word: "manager", noteZh: "", kind: "sound", sound: "n", lines: [{ ...line, zh: null }] },
    ])
    expect(parseOverviewBody({ summary: ["一段"] })?.shadow).toEqual([])
  })

  it("says what goes wrong in a word when the mentor's note is empty", () => {
    expect(shadowPhrase("dropped", "dih")).toBe("Drops the “dih”")
    expect(shadowPhrase("ending", "t")).toBe("Misses the “t” at the end")
    expect(shadowPhrase("sound", "n")).toBe("The “n” is unclear")
    expect(shadowPhrase("dropped", "dɪ")).toBe("Drops a syllable")
    expect(shadowPhrase("ending", "ŋ")).toBe("Misses the end")
    expect(shadowPhrase("sound", "ɪ")).toBe("One sound is unclear")
    expect(shadowPhrase("unclear", null)).toBe("Not clear overall")
    expect(shadowPhrase("sound", null)).toBe("Not clear overall")
  })

  it("reads a week review's five parts, and a part that does not hold as none", () => {
    const body = parseOverviewBody({
      version: 2,
      summary: null,
      review: {
        lead: "这周你开始注意语气了。",
        activity: "",
        patterns: {
          textZh: "有两处读成了字面意思。",
          rows: [
            {
              kind: "expression",
              ref: "pick up#1",
              title: "pick up",
              label: "Literal interpretation",
              noteZh: "读成了拿起。",
            },
            { kind: "habit", ref: "h1", title: null, label: "Learning habit", noteZh: "只看中文。" },
            { kind: "expression", ref: "x#0", title: "x", label: "y", noteZh: "" },
          ],
        },
        progress: { rows: [] },
        focus: "下周练语气。",
      },
      practise: [
        { profileId: "p", kind: "expression", lemmaKey: "a", senseNo: 1, reasons: [], weakness: "nuance" },
        { profileId: "q", kind: "expression", lemmaKey: "b", senseNo: 1, reasons: [], weakness: "pattern" },
      ],
    })
    expect(body?.review).toEqual({
      lead: "这周你开始注意语气了。",
      activity: null,
      patterns: {
        text: "有两处读成了字面意思。",
        rows: [
          { title: "pick up", label: "Literal interpretation", zh: "读成了拿起。" },
          { title: null, label: "Learning habit", zh: "只看中文。" },
        ],
      },
      progress: null,
      focus: "下周练语气。",
    })
    expect(body?.practise.map(entry => entry.profileId)).toEqual(["p"])
  })

  it("treats an empty summary as none", () => {
    expect(parseOverviewBody({ summary: [] })?.summary).toBeNull()
  })

  it("accepts a goal up to its limit, trimmed, and an empty one as clearing it", () => {
    expect(parseGoal({ text: "  talk about AI products  " })).toBe("talk about AI products")
    expect(parseGoal({ text: "" })).toBe("")
    expect(parseGoal({ text: "x".repeat(301) })).toBeNull()
    expect(parseGoal({})).toBeNull()
  })
})
