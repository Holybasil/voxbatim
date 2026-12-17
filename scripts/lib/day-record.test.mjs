import assert from "node:assert/strict"
import { describe, it } from "node:test"

import { learnerDayFor } from "../../shared/day.ts"
import {
  DAYS_BACK,
  DAY_SUMMARY_VERSION,
  SHADOW_DAY_VERSION,
  checkDayBody,
  dayBody,
  dayBounds,
  dayNoteState,
  daysToWrite,
  isEmptyDay,
  lastActivityByDay,
  mapLimit,
  needsWeek,
  shadowedDays,
  shouldWriteDay,
  summariseDay,
  weekBounds,
} from "./day-record.mjs"

const noData = {
  listening: [],
  completions: [],
  saves: [],
  analyses: [],
  questions: [],
  practice: [],
  attempts: [],
  shadowed: [],
  firstSessions: new Map(),
}

const heard = (text, accuracy = 90) => ({
  text,
  filler: false,
  learner: { accuracy, error: "None", phonemes: [{ phoneme: "ih", accuracy }] },
  original: { accuracy: 95, error: "None", phonemes: [{ phoneme: "ih", accuracy: 95 }] },
  lit: accuracy >= 60,
})
const take = (at, sentence, words, score = 80) => ({ at, slug: "a", sentence, score, words })

describe("dayBounds", () => {
  it("is the UTC+8 day as half-open UTC instants", () => {
    assert.deepEqual(dayBounds("2026-11-23"), {
      from: "2026-11-22T16:00:00.000Z",
      until: "2026-11-23T16:00:00.000Z",
    })
  })

  it("follows the offset it is given", () => {
    assert.deepEqual(dayBounds("2026-11-23", learnerDayFor(-5).dayStartOf), {
      from: "2026-11-23T05:00:00.000Z",
      until: "2026-11-24T05:00:00.000Z",
    })
  })
})

describe("weekBounds", () => {
  it("is the previous complete Monday-to-Sunday week on a Tuesday", () => {
    assert.deepEqual(weekBounds("2026-11-24"), {
      start: "2026-11-16",
      end: "2026-11-22",
      from: "2026-11-15T16:00:00.000Z",
      until: "2026-11-22T16:00:00.000Z",
    })
  })

  it("follows the offset it is given", () => {
    assert.deepEqual(weekBounds("2026-11-24", learnerDayFor(-5).dayStartOf), {
      start: "2026-11-16",
      end: "2026-11-22",
      from: "2026-11-16T05:00:00.000Z",
      until: "2026-11-23T05:00:00.000Z",
    })
  })

  it("is the week that just ended on a Monday", () => {
    const week = weekBounds("2026-11-30")
    assert.equal(week.start, "2026-11-23")
    assert.equal(week.end, "2026-11-29")
  })

  it("never takes the week still running on a Sunday", () => {
    const week = weekBounds("2026-11-29")
    assert.equal(week.start, "2026-11-16")
    assert.equal(week.end, "2026-11-22")
  })
})

describe("needsWeek", () => {
  it("runs when no overview carries last week", () => {
    const result = needsWeek({ today: "2026-11-30", overviews: [{ week: { start: "2026-11-16" } }, { week: null }] })
    assert.equal(result.run, true)
    assert.deepEqual(result.week, weekBounds("2026-11-30"))
    assert.match(result.reason, /2026-11-23/)
  })

  it("does not run once that week has one, so a missed Monday is caught up on Tuesday only", () => {
    const result = needsWeek({ today: "2026-12-01", overviews: [{ week: { start: "2026-11-23", end: "2026-11-29" } }] })
    assert.equal(result.run, false)
  })

  it("runs anyway when forced", () => {
    const result = needsWeek({ today: "2026-12-01", overviews: [{ week: { start: "2026-11-23" } }], force: true })
    assert.equal(result.run, true)
    assert.match(result.reason, /forced/)
  })
})

describe("daysToWrite", () => {
  it("starts an account with no record yet at yesterday, never today", () => {
    assert.deepEqual(
      daysToWrite({ today: "2026-11-27", existing: [], lastActivity: {}, first: null }).map(entry => entry.day),
      ["2026-11-26"],
    )
    assert.equal(DAYS_BACK, 7)
  })

  it("fills the last seven days that have no record, never before the account's first record", () => {
    assert.deepEqual(
      daysToWrite({ today: "2026-11-27", existing: [], lastActivity: {}, first: "2026-11-24" }).map(entry => entry.day),
      ["2026-11-24", "2026-11-25", "2026-11-26"],
    )
    assert.deepEqual(
      daysToWrite({ today: "2026-12-20", existing: [], lastActivity: {}, first: "2026-11-24" }).map(entry => entry.day),
      ["2026-12-13", "2026-12-14", "2026-12-15", "2026-12-16", "2026-12-17", "2026-12-18", "2026-12-19"],
    )
  })

  it("rewrites a day whose last activity is later than the record, and leaves the rest", () => {
    const result = daysToWrite({
      today: "2026-11-28",
      first: "2026-11-24",
      existing: [
        { period: "2026-11-24", updatedAt: "2026-11-24T19:17:00.000Z" },
        { period: "2026-11-25", updatedAt: "2026-11-25T19:17:00.000Z" },
        { period: "2026-11-26", updatedAt: "2026-11-26T19:17:00.000Z" },
        { period: "2026-11-27", updatedAt: "2026-11-27T19:17:00.000Z", retry: true },
      ],
      lastActivity: {
        "2026-11-24": "2026-11-24T15:00:00.000Z",
        "2026-11-25": "2026-11-26T01:00:00.000Z",
      },
    })
    assert.deepEqual(result, [
      { day: "2026-11-25", why: "newer activity" },
      { day: "2026-11-27", why: "retry" },
    ])
  })

  it("rewrites a record from before shadowing was read when that day has shadowing, and leaves one without", () => {
    const result = daysToWrite({
      today: "2026-12-09",
      first: "2026-12-01",
      existing: [
        { period: "2026-12-05", updatedAt: "2026-12-05T19:17:00.000Z", version: 1 },
        { period: "2026-12-06", updatedAt: "2026-12-06T19:17:00.000Z", version: 1 },
        { period: "2026-12-07", updatedAt: "2026-12-07T19:17:00.000Z", version: 2 },
        { period: "2026-12-08", updatedAt: "2026-12-08T19:17:00.000Z" },
      ],
      lastActivity: {},
      shadowed: new Set(["2026-12-05", "2026-12-07", "2026-12-08"]),
    })
    assert.deepEqual(result, [
      { day: "2026-12-02", why: "missing" },
      { day: "2026-12-03", why: "missing" },
      { day: "2026-12-04", why: "missing" },
      { day: "2026-12-05", why: "shadowing" },
      { day: "2026-12-08", why: "shadowing" },
    ])
    assert.equal(DAY_SUMMARY_VERSION, 3)
    assert.equal(SHADOW_DAY_VERSION, 2)
  })
})

describe("shouldWriteDay", () => {
  it("keeps the old record when a rewrite for shadowing or a retry gets no comment", () => {
    assert.equal(shouldWriteDay({ why: "shadowing", failed: true, bodyProblems: [] }), false)
    assert.equal(shouldWriteDay({ why: "retry", failed: true, bodyProblems: [] }), false)
  })

  it("writes a rewrite that got its comment, and a new day even without one", () => {
    assert.equal(shouldWriteDay({ why: "shadowing", failed: false, bodyProblems: [] }), true)
    assert.equal(shouldWriteDay({ why: "missing", failed: true, bodyProblems: [] }), true)
    assert.equal(shouldWriteDay({ why: "newer activity", failed: true, bodyProblems: [] }), true)
  })

  it("never writes a body the page could not read", () => {
    assert.equal(shouldWriteDay({ why: "missing", failed: false, bodyProblems: ["day x is not YYYY-MM-DD"] }), false)
  })
})

describe("lastActivityByDay / summariseDay", () => {
  const data = {
    listening: [
      { slug: "a", seconds: 600, at: "2026-11-23T01:00:00.000Z" },
      { slug: "a", seconds: 300, at: "2026-11-23T02:00:00.000Z" },
      { slug: "b", seconds: 1200, at: "2026-11-23T03:00:00.000Z" },
      { slug: "a", seconds: 900, at: "2026-11-23T17:00:00.000Z" },
    ],
    completions: [{ slug: "b", at: "2026-11-23T04:00:00.000Z" }],
    saves: [
      {
        lemmaKey: "pick up",
        senseNo: 1,
        display: "pick up",
        slug: "a",
        sentenceText: "I'll pick you up.",
        at: "2026-11-23T02:30:00.000Z",
      },
    ],
    analyses: [{ slug: "a", sentenceText: "I'll pick you up.", at: "2026-11-23T02:20:00.000Z" }],
    questions: [{ slug: "a", sentenceText: "I'll pick you up.", question: "Why up?", at: "2026-11-23T02:25:00.000Z" }],
    practice: [
      { correct: true, key: "pick up#1", at: "2026-11-23T05:00:00.000Z" },
      { correct: false, key: "pick up#1", at: "2026-11-23T05:01:00.000Z" },
      { correct: true, key: "kind of#0", at: "2026-11-23T05:02:00.000Z" },
    ],
    attempts: [
      {
        sessionId: "2026-11-23",
        lemmaKey: "to be fair",
        senseNo: 0,
        display: "to be fair",
        kind: "translate",
        answer: "为了公平",
        referenceZh: "说句公道话",
        grade: 1,
        intervalBefore: 3,
        intervalAfter: 0.1,
        appliedAt: "2026-11-23T14:00:00.000Z",
      },
      {
        sessionId: "2026-11-23",
        lemmaKey: "to be fair",
        senseNo: 0,
        display: "to be fair",
        grade: 3,
        intervalBefore: 0.1,
        intervalAfter: 1,
        appliedAt: "2026-11-23T14:05:00.000Z",
      },
      {
        sessionId: "2026-11-23",
        lemmaKey: "kind of",
        senseNo: 0,
        display: "kind of",
        grade: 3,
        intervalBefore: 15,
        intervalAfter: 40,
        appliedAt: "2026-11-23T14:02:11.000Z",
      },
      {
        sessionId: "2026-11-23",
        lemmaKey: "honestly",
        senseNo: 0,
        display: "honestly",
        grade: 2,
        intervalBefore: -1,
        intervalAfter: -1,
        appliedAt: "2026-11-23T14:01:00.000Z",
      },
      {
        sessionId: "2026-11-22",
        lemmaKey: "kind of",
        senseNo: 0,
        display: "kind of",
        grade: 1,
        intervalBefore: 1,
        intervalAfter: 0,
        appliedAt: "2026-11-23T15:30:00.000Z",
      },
    ],
    shadowed: [],
    firstSessions: new Map([
      ["to be fair\u00000", "2026-11-10"],
      ["kind of\u00000", "2026-11-01"],
      ["honestly\u00000", "2026-11-23"],
    ]),
  }

  it("dates review by learning day and everything else by the UTC+8 clock", () => {
    assert.deepEqual(lastActivityByDay(data), {
      "2026-11-22": "2026-11-23T15:30:00.000Z",
      "2026-11-23": "2026-11-23T14:05:00.000Z",
      "2026-11-24": "2026-11-23T17:00:00.000Z",
    })
  })

  it("counts one day's listening, review, saves, explanations, follow-ups and practice", () => {
    const day = summariseDay("2026-11-23", data)
    assert.deepEqual(day.listened, [
      { slug: "b", seconds: 1200 },
      { slug: "a", seconds: 900 },
    ])
    assert.equal(day.listenedSeconds, 2100)
    assert.deepEqual(day.finished, ["b"])
    assert.deepEqual(day.review, {
      cards: 3,
      fresh: 1,
      reviewed: 2,
      rightFirst: 2,
      learned: 1,
      learnedKeys: ["kind of#0"],
      missedFirst: [
        {
          lemmaKey: "to be fair",
          senseNo: 0,
          display: "to be fair",
          kind: "translate",
          answer: "为了公平",
          referenceZh: "说句公道话",
        },
      ],
    })
    assert.equal(day.saved.length, 1)
    assert.equal(day.explained.length, 1)
    assert.equal(day.asked.length, 1)
    assert.deepEqual(day.practice, {
      answered: 3,
      right: 2,
      byKey: [
        { key: "pick up#1", right: 1, wrong: 1 },
        { key: "kind of#0", right: 1, wrong: 0 },
      ],
    })
    assert.equal(day.lastActivityAt, "2026-11-23T14:05:00.000Z")
    assert.equal(isEmptyDay(day), false)
  })

  it("is empty with no listening, review, saves, explanations, follow-ups, practice or finished episode", () => {
    assert.equal(isEmptyDay(summariseDay("2026-11-23", noData)), true)
    const day = summariseDay("2026-11-23", { ...noData, completions: [{ slug: "b", at: "2026-11-23T04:00:00.000Z" }] })
    assert.equal(isEmptyDay(day), false)
    assert.equal(day.review.learned, null)
    assert.equal(isEmptyDay(summariseDay("2026-11-23", { ...noData, listening: [data.listening[0]] })), false)
    assert.equal(isEmptyDay(summariseDay("2026-11-23", { ...noData, attempts: [data.attempts[2]] })), false)
  })

  it("counts a day with nothing but shadowing as a day with activity", () => {
    const shadowed = [
      take("2026-11-23T02:00:00.000Z", "It is in.", [heard("It"), heard("is", 20), heard("in.")], 60),
      take("2026-11-23T02:01:00.000Z", "It is in.", [heard("It"), heard("is"), heard("in.")], 90),
      take("2026-11-23T17:00:00.000Z", "It is in.", [heard("It"), heard("is"), heard("in.")], 90),
    ]
    const data = { ...noData, shadowed }
    assert.deepEqual(lastActivityByDay(data), {
      "2026-11-23": "2026-11-23T02:01:00.000Z",
      "2026-11-24": "2026-11-23T17:00:00.000Z",
    })
    assert.deepEqual([...shadowedDays(shadowed)].sort(), ["2026-11-23", "2026-11-24"])
    const day = summariseDay("2026-11-23", data)
    assert.equal(day.shadowed.lines, 1)
    assert.equal(day.shadowed.takes, 2)
    assert.deepEqual(
      day.shadowed.words.map(entry => [entry.word, entry.takes, entry.dark, entry.fixed]),
      [["is", 2, 1, 1]],
    )
    assert.equal(day.lastActivityAt, "2026-11-23T02:01:00.000Z")
    assert.equal(isEmptyDay(day), false)
    const body = dayBody({ day: "2026-11-23", summary: day })
    assert.equal(body.empty, false)
    assert.equal(body.version, 3)
    assert.deepEqual(checkDayBody(body), [])
  })

  it("leaves learned unknown when no answer that day recorded its intervals", () => {
    const day = summariseDay("2026-11-23", {
      ...noData,
      attempts: [data.attempts[3]],
      firstSessions: data.firstSessions,
    })
    assert.equal(day.review.learned, null)
    assert.equal(day.review.fresh, 1)
  })
})

describe("dayBody / checkDayBody", () => {
  const summary = summariseDay("2026-11-23", {
    ...noData,
    listening: [{ slug: "a", seconds: 600, at: "2026-11-23T14:02:11.000Z" }],
  })
  const row = { ref: "pick up#1", title: "pick up", label: "Saved · Explained the line", zh: "接人，不是捡起。" }
  const sections = {
    remember: { rows: [row] },
    gotIt: null,
    comeBack: null,
  }
  const next = {
    textZh: "下次听到时留意它的宾语位置。",
    from: "list",
    overviewId: "ov-1",
    item: { kind: "expression", profileId: "p1", expression: "pick up", weakness: "literal" },
    label: "Literal interpretation",
    zh: "按字面读成了捡起来。",
  }

  it("writes an empty day with no sections, no next step and no activity time", () => {
    const empty = summariseDay("2026-11-23", noData)
    const body = dayBody({ day: "2026-11-23", summary: empty })
    assert.deepEqual(body, {
      version: DAY_SUMMARY_VERSION,
      day: "2026-11-23",
      empty: true,
      lastActivityAt: null,
      lead: null,
      sections: null,
      next: null,
      comment: null,
    })
    assert.deepEqual(checkDayBody(body), [])
  })

  it("writes a day with its sections and its next step", () => {
    const body = dayBody({
      day: "2026-11-23",
      summary,
      lead: "今天你一直在追问说法之间的差别。",
      sections,
      next,
    })
    assert.deepEqual(body, {
      version: DAY_SUMMARY_VERSION,
      day: "2026-11-23",
      empty: false,
      lastActivityAt: "2026-11-23T14:02:11.000Z",
      lead: "今天你一直在追问说法之间的差别。",
      sections,
      next,
      comment: null,
    })
    assert.deepEqual(checkDayBody(body), [])
    assert.deepEqual(checkDayBody({ ...body, sections: null, next: null }), [])
  })

  it("refuses a body the page could not read", () => {
    const body = dayBody({ day: "2026-11-23", summary, sections, next })
    assert.ok(checkDayBody({ ...body, day: "23 Nov" }).length > 0)
    assert.ok(checkDayBody({ ...body, sections: { ...sections, remember: { rows: [] } } }).length > 0)
    assert.ok(checkDayBody({ ...body, sections: { ...sections, gotIt: { rows: [{ ...row, zh: "" }] } } }).length > 0)
    assert.ok(checkDayBody({ ...body, next: { ...next, from: "elsewhere" } }).length > 0)
    assert.ok(checkDayBody({ ...body, next: { ...next, item: { kind: "shadow" } } }).length > 0)
    assert.ok(checkDayBody({ ...body, empty: true }).length > 0)
  })
})

describe("mapLimit", () => {
  it("keeps the order and never runs more than the limit at once", async () => {
    let running = 0
    let most = 0
    const results = await mapLimit([5, 1, 4, 2, 3], 3, async n => {
      running += 1
      most = Math.max(most, running)
      await new Promise(resolve => setTimeout(resolve, n))
      running -= 1
      return n * 10
    })
    assert.deepEqual(results, [50, 10, 40, 20, 30])
    assert.equal(most, 3)
  })
})

describe("dayNoteState", () => {
  it("asks to write a day again only when its stored note has nothing to show", () => {
    const v3 = { version: 3, empty: false, sections: null, next: null, lead: null }
    assert.deepEqual(dayNoteState({ version: 2, empty: false, comment: ["好"] }), { retry: false, version: 2 })
    assert.deepEqual(dayNoteState({ version: 2, empty: false }), { retry: true, version: 2 })
    assert.deepEqual(dayNoteState(v3), { retry: true, version: 3 })
    assert.deepEqual(dayNoteState({ ...v3, lead: "今天只听了一集。" }), { retry: false, version: 3 })
    assert.deepEqual(dayNoteState({ version: 3, empty: true }), { retry: false, version: 3 })
    assert.deepEqual(dayNoteState(null), { retry: false, version: 1 })
  })
})
