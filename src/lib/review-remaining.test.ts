import { describe, expect, it } from "vitest"

import type { GradedAttempt, PlanItem } from "./review-plan"
import { type DayState, type StoredPlan, leftOf, remainingPlan, reviewDotOf, storedPlanOf } from "./review-remaining"

const DAY_START = new Date("2026-11-13T16:00:00.000Z")
const DAY_END = new Date("2026-11-14T16:00:00.000Z")
const NOW = new Date("2026-11-14T05:00:00.000Z")

const own = (lemmaKey: string, unitId = `u-${lemmaKey}`) => ({
  source: "own" as const,
  slug: "mine",
  episodeName: "Mine",
  text: `They ${lemmaKey} it.`,
  span: lemmaKey,
  zh: null,
  unitId,
})

const item = (lemmaKey: string, patch: Partial<PlanItem> = {}): PlanItem => ({
  key: `${lemmaKey}\u00001`,
  card: {
    lemmaKey,
    senseNo: 1,
    lemmaDisplay: lemmaKey,
    senseZh: "意思",
    forms: [lemmaKey],
    isNew: false,
    state: 2,
    rowVersion: 3,
  },
  sentence: own(lemmaKey),
  own: own(lemmaKey),
  kind: "translate",
  missing: false,
  generatedId: null,
  graded: null,
  dueAt: "2026-11-12T00:00:00.000Z",
  ...patch,
})

const generated = (lemmaKey: string) =>
  item(lemmaKey, {
    sentence: {
      source: "generated",
      slug: null,
      episodeName: null,
      text: `We ${lemmaKey} again today.`,
      span: lemmaKey,
      zh: "我们今天又做了。",
      unitId: null,
    },
    generatedId: `generated:2026-11-14:u1:${lemmaKey}:1`,
  })

const stored = (items: PlanItem[], patch: Partial<StoredPlan> = {}): StoredPlan => ({
  version: 1,
  sessionId: "2026-11-14",
  dayStart: DAY_START.toISOString(),
  dayEnd: DAY_END.toISOString(),
  limit: 25,
  carriedOver: 0,
  items,
  ...patch,
})

const card = (lemmaKey: string, patch: Partial<DayState["cards"][number]> = {}) => ({
  lemmaKey,
  senseNo: 1,
  due: new Date("2026-11-12T00:00:00.000Z"),
  state: 2,
  suspended: false,
  rowVersion: 3,
  ...patch,
})

const state = (keys: string[], patch: Partial<DayState> = {}): DayState => ({
  dayEnd: DAY_END,
  cards: keys.map(key => card(key)),
  units: keys.map(key => ({ id: `u-${key}`, lemmaKey: key, senseNo: 1 })),
  answered: [],
  graded: [],
  doneToday: 0,
  newToday: 0,
  fuseTripped: false,
  ...patch,
})

const keys = (plan: { items: PlanItem[] }) => plan.items.map(entry => entry.card.lemmaKey)

describe("remainingPlan", () => {
  it("drops the cards answered today, on this device or another", () => {
    const result = remainingPlan(
      stored([item("a"), item("b"), item("c")]),
      state(["a", "b", "c"], { answered: [{ lemmaKey: "b", senseNo: 1 }], doneToday: 1 }),
    )
    expect(keys(result)).toEqual(["a", "c"])
    expect(result.doneToday).toBe(1)
  })

  it("brings back a card answered wrong today, due at the minute it is due", () => {
    const due = new Date(NOW.getTime() + 10 * 60_000)
    const result = remainingPlan(
      stored([item("wrong")]),
      state(["wrong"], {
        cards: [card("wrong", { state: 3, due, rowVersion: 4 })],
        answered: [{ lemmaKey: "wrong", senseNo: 1 }],
      }),
    )
    expect(result.items).toHaveLength(1)
    expect(result.items[0]).toMatchObject({ kind: "cloze", dueAt: due.toISOString(), generatedId: null })
    expect(result.items[0].card).toMatchObject({ state: 3, rowVersion: 4 })
  })

  it("asks a mentor sentence answered wrong again on the saved sentence", () => {
    const result = remainingPlan(
      stored([generated("wrong")]),
      state(["wrong"], {
        cards: [card("wrong", { state: 3, due: NOW })],
        answered: [{ lemmaKey: "wrong", senseNo: 1 }],
      }),
    )
    expect(result.items[0].sentence).toEqual(own("wrong"))
    expect(result.items[0].generatedId).toBeNull()
  })

  it("does not bring back a card answered wrong whose next step is tomorrow", () => {
    const result = remainingPlan(
      stored([item("late")]),
      state(["late"], {
        cards: [card("late", { state: 3, due: DAY_END })],
        answered: [{ lemmaKey: "late", senseNo: 1 }],
      }),
    )
    expect(result.items).toEqual([])
  })

  it("takes each card's row version and state as they are now", () => {
    const result = remainingPlan(
      stored([
        item("moved"),
        item("fresh", { card: { ...item("fresh").card, isNew: true, state: null, rowVersion: 0 } }),
      ]),
      state(["moved", "fresh"], { cards: [card("moved", { rowVersion: 7, state: 2 })] }),
    )
    expect(result.items.map(entry => entry.card)).toMatchObject([
      { lemmaKey: "moved", rowVersion: 7, isNew: false },
      { lemmaKey: "fresh", rowVersion: 0, isNew: true, state: null },
    ])
  })

  it("puts a translation graded but not yet submitted first, with its grade", () => {
    const graded: GradedAttempt = {
      id: "attempt-1",
      lemmaKey: "b",
      senseNo: 1,
      source: "own",
      slug: "mine",
      sentenceText: "They b it.",
      span: "b",
      unitId: "u-b",
      answer: "他们做了",
      feedback: { rating: 2 },
      mentorGrade: 2,
      textShown: false,
      replays: 1,
      referenceZh: "他们做了。",
    }
    const result = remainingPlan(stored([item("a"), item("b")]), state(["a", "b"], { graded: [graded] }))
    expect(keys(result)).toEqual(["b", "a"])
    expect(result.items[0]).toMatchObject({
      kind: "translate",
      graded: { attemptId: "attempt-1", answer: "他们做了", mentorGrade: 2 },
      sentence: { text: "They b it.", episodeName: "Mine", zh: "他们做了。" },
    })
  })

  it("drops cards paused or removed since the night", () => {
    const result = remainingPlan(
      stored([item("paused"), item("removed"), item("kept")]),
      state(["paused", "kept"], { cards: [card("paused", { suspended: true }), card("kept")] }),
    )
    expect(keys(result)).toEqual(["kept"])
  })

  it("moves a question off a saved sentence whose expression was removed onto one still saved", () => {
    const result = remainingPlan(
      stored([item("two", { sentence: own("two", "u-gone"), own: own("two", "u-two") })]),
      state(["two"]),
    )
    expect(result.items[0].sentence?.unitId).toBe("u-two")
  })

  it("turns translations into blanks once the fuse has tripped, carrying over what has no blank", () => {
    const result = remainingPlan(
      stored([item("own"), generated("mentor"), item("plain", { sentence: { ...own("plain"), span: "missing" } })]),
      state(["own", "mentor", "plain"], { fuseTripped: true }),
    )
    expect(result.items.map(entry => [entry.card.lemmaKey, entry.kind, entry.sentence?.source])).toEqual([
      ["own", "cloze", "own"],
      ["mentor", "cloze", "own"],
    ])
    expect(result.carriedOver).toBe(1)
    expect(result.fuseTripped).toBe(true)
  })

  it("keeps the cards brought forward on a day with nothing due, which are not due today", () => {
    const ahead = stored([item("ahead", { dueAt: "2026-11-20T00:00:00.000Z" })], { limit: null })
    const result = remainingPlan(ahead, state(["ahead"], { cards: [card("ahead", { due: new Date("2026-11-20") })] }))
    expect(keys(result)).toEqual(["ahead"])
    expect(result.limit).toBeNull()
  })

  it("keeps a card whose saved sentence is gone from the captions, to say so", () => {
    const result = remainingPlan(stored([item("gone", { missing: true, sentence: null, kind: null })]), state(["gone"]))
    expect(result.items[0].missing).toBe(true)
  })
})

describe("storedPlanOf", () => {
  const day = { sessionId: "2026-11-14", dayStart: DAY_START }

  it("reads a plan made for this day", () => {
    expect(storedPlanOf(stored([]), day)?.sessionId).toBe("2026-11-14")
  })

  it("gives each item back the key the night left out", () => {
    const bare: Partial<PlanItem> = item("a")
    delete bare.key
    expect(storedPlanOf(stored([bare as PlanItem]), day)?.items[0].key).toBe("a\u00001")
  })

  it("refuses a plan whose day starts elsewhere, as for a browser in another time zone", () => {
    expect(storedPlanOf(stored([]), { ...day, dayStart: new Date("2026-11-14T05:00:00.000Z") })).toBeNull()
    expect(storedPlanOf({ ...stored([]), version: 2 }, day)).toBeNull()
    expect(storedPlanOf(null, day)).toBeNull()
  })
})

describe("leftOf", () => {
  it("counts what is left, up to the day's cap", () => {
    expect(leftOf({ limit: 25, doneToday: 24, items: [item("a"), item("b")] })).toBe(1)
    expect(leftOf({ limit: null, doneToday: 30, items: [item("a"), item("b", { missing: true })] })).toBe(1)
  })
})

describe("reviewDotOf", () => {
  it("is red before the first answer, yellow part way, and gone when done or not planned", () => {
    expect(reviewDotOf({ planned: true, done: 0, left: 12 })).toBe("unstarted")
    expect(reviewDotOf({ planned: true, done: 3, left: 9 })).toBe("started")
    expect(reviewDotOf({ planned: true, done: 12, left: 0 })).toBeNull()
    expect(reviewDotOf({ planned: false, done: 0, left: 0 })).toBeNull()
    expect(reviewDotOf(undefined)).toBeNull()
  })
})
