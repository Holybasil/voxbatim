import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { describe, it } from "node:test"

import {
  DAY_TITLE,
  NAME_MAX,
  WEEK_TITLE,
  dayLine,
  excerpt,
  failureLine,
  pushable,
  sendOutcome,
  shouldMarkPushed,
} from "./push.ts"

const cases = JSON.parse(readFileSync(new URL("../../shared/push-cases.json", import.meta.url), "utf8"))

describe("excerpt (shared/push-cases.json)", () => {
  for (const { name, text, out } of cases.excerpt) it(name, () => assert.equal(excerpt(text), out))
})

const today = "2026-12-02"
const dayRow = (over = {}) => ({
  id: "d1",
  kind: "day_summary",
  period: "2026-12-01",
  seen_at: null,
  pushed_at: null,
  body: { empty: false, comment: ["  今天听了\n很多。", "第二段"], listen: [] },
  ...over,
})
const weekRow = (over = {}) => ({
  id: "w1",
  kind: "mentor_overview",
  period: today,
  seen_at: null,
  pushed_at: null,
  body: { week: { start: "2026-11-23", end: "2026-11-29" }, summary: ["这周你复习了很多。", "下周"] },
  ...over,
})

const hiring = "What AI Hiring Managers Want Right Now"
const keynote = "Github Universe Keynote Recap"

describe("dayLine", () => {
  it("the most-listened episode with its minutes, the others counted, then the cards reviewed", () => {
    const stats = {
      listened: [
        { name: hiring, seconds: 372 },
        { name: keynote, seconds: 41 },
      ],
      reviewed: 12,
    }
    assert.equal(dayLine(stats), `6 min of ${hiring} +1 more · 12 reviewed`)
  })

  it("one episode and no review", () => {
    assert.equal(dayLine({ listened: [{ name: hiring, seconds: 3600 }], reviewed: 0 }), `60 min of ${hiring}`)
  })

  it("review alone", () => {
    assert.equal(dayLine({ listened: [], reviewed: 3 }), "3 reviewed")
  })

  it("under half a minute still reads as a minute", () => {
    assert.equal(dayLine({ listened: [{ name: hiring, seconds: 20 }], reviewed: 0 }), `1 min of ${hiring}`)
  })

  it("a long name is cut so the review count survives", () => {
    const line = dayLine({ listened: [{ name: "x".repeat(200), seconds: 120 }], reviewed: 5 })
    assert.equal(line, `2 min of ${"x".repeat(NAME_MAX - 1)}… · 5 reviewed`)
  })

  it("neither listening nor review leaves the body empty", () => {
    assert.equal(dayLine({ listened: [], reviewed: 0 }), "")
    assert.equal(dayLine({ listened: [], reviewed: 0, shadowed: 0 }), "")
  })

  it("shadowing alone is the whole body", () => {
    assert.equal(dayLine({ listened: [], reviewed: 0, shadowed: 5 }), "5 lines shadowed")
    assert.equal(dayLine({ listened: [], reviewed: 0, shadowed: 1 }), "1 line shadowed")
  })

  it("shadowing comes after listening and review", () => {
    const stats = { listened: [{ name: hiring, seconds: 372 }], reviewed: 12, shadowed: 5 }
    assert.equal(dayLine(stats), `6 min of ${hiring} · 12 reviewed · 5 lines shadowed`)
  })
})

describe("pushable", () => {
  it("yesterday's day record: title, yesterday's numbers, its summary page", () => {
    const stats = { listened: [{ name: hiring, seconds: 372 }], reviewed: 12 }
    assert.deepEqual(pushable(dayRow(), today, stats), {
      id: "d1",
      topic: "day",
      title: DAY_TITLE,
      body: `6 min of ${hiring} · 12 reviewed`,
      path: "/records/2026-12-01/summary",
    })
    assert.equal(DAY_TITLE, "Yesterday’s summary, fresh off the press!")
  })

  it("this run's weekly summary goes to its week's summary page", () => {
    assert.deepEqual(pushable(weekRow(), today), {
      id: "w1",
      topic: "week",
      title: WEEK_TITLE,
      body: "这周你复习了很多。",
      path: "/records/week/2026-11-23/summary",
    })
    assert.equal(WEEK_TITLE, "A little look back at your week.")
  })

  it("a day with nothing but shadowing is pushed with its lines", () => {
    const row = dayRow({ body: { empty: false, comment: ["跟读了五句。"], listen: [] } })
    assert.deepEqual(pushable(row, today, { listened: [], reviewed: 0, shadowed: 5 }), {
      id: "d1",
      topic: "day",
      title: DAY_TITLE,
      body: "5 lines shadowed",
      path: "/records/2026-12-01/summary",
    })
  })

  it("an empty day is not pushed", () => {
    assert.equal(pushable(dayRow({ body: { empty: true, comment: null } }), today), null)
  })

  it("a day in the new format is pushed when it has a row or a next step, and not when it has neither", () => {
    const row = { ref: "pick up#1", title: "pick up", label: "Saved", zh: "接人。" }
    const sections = { remember: { rows: [row] }, gotIt: null, comeBack: null }
    const stats = { listened: [], reviewed: 1 }
    assert.ok(pushable(dayRow({ body: { version: 3, empty: false, sections, next: null, listen: [] } }), today, stats))
    assert.equal(
      pushable(dayRow({ body: { version: 3, empty: false, sections: null, next: null, listen: [] } }), today, stats),
      null,
    )
  })

  it("a day whose comment failed is not pushed", () => {
    assert.equal(pushable(dayRow({ body: { empty: false, comment: null } }), today), null)
  })

  it("an earlier day, rewritten or filled in, is not pushed", () => {
    assert.equal(pushable(dayRow({ period: "2026-11-30" }), today), null)
  })

  it("a record already pushed is not pushed again", () => {
    assert.equal(pushable(dayRow({ pushed_at: "2026-12-02T01:00:00Z" }), today), null)
    assert.equal(pushable(weekRow({ pushed_at: "2026-12-02T01:00:00Z" }), today), null)
  })

  it("a record already seen is not pushed", () => {
    assert.equal(pushable(dayRow({ seen_at: "2026-12-02T01:00:00Z" }), today), null)
  })

  it("a weekly review opens with its lead, or says it is ready when the lead was not written", () => {
    const week = { start: "2026-11-23", end: "2026-11-29" }
    const review = lead => ({ lead, activity: null, patterns: null, progress: null, focus: null })
    assert.equal(
      pushable(weekRow({ body: { version: 2, week, summary: null, review: review("这周你读懂了更多短语。") } }), today)!
        .body,
      "这周你读懂了更多短语。",
    )
    assert.equal(
      pushable(weekRow({ body: { version: 2, week, summary: null, review: review(null) } }), today)!.body,
      "Your week in review is ready.",
    )
  })

  it("a weekly summary from an earlier run is not pushed", () => {
    assert.equal(pushable(weekRow({ period: "2026-12-01" }), today), null)
  })

  it("a weekly overview whose summary failed is not pushed", () => {
    assert.equal(
      pushable(weekRow({ body: { week: { start: "2026-11-23", end: "2026-11-29" }, summary: null } }), today),
      null,
    )
  })

  it("an overview with no week is not pushed", () => {
    assert.equal(pushable(weekRow({ body: { summary: ["x"] } }), today), null)
  })
})

describe("sendOutcome", () => {
  it("no error is sent", () => assert.deepEqual(sendOutcome(null), { kind: "sent" }))
  it("404 and 410 mean the subscription is gone", () => {
    assert.deepEqual(sendOutcome({ statusCode: 404, body: "" }), { kind: "gone" })
    assert.deepEqual(sendOutcome({ statusCode: 410, body: "Unregistered" }), { kind: "gone" })
  })
  it("400 BadWebPushToken is recorded, not deleted", () => {
    assert.deepEqual(sendOutcome({ statusCode: 400, body: '{"reason":"BadWebPushToken"}' }), {
      kind: "failed",
      reason: '400 {"reason":"BadWebPushToken"}',
    })
  })
  it("a network error keeps its message", () => {
    assert.deepEqual(sendOutcome(new Error("socket hang up")), { kind: "failed", reason: "socket hang up" })
  })
})

describe("shouldMarkPushed", () => {
  it("once at least one device took it", () => {
    assert.equal(shouldMarkPushed([{ kind: "failed", reason: "x" }, { kind: "sent" }]), true)
  })
  it("not when every send failed, so a rerun tries again", () => {
    assert.equal(shouldMarkPushed([{ kind: "failed", reason: "x" }]), false)
  })
  it("not when every subscription was gone", () => {
    assert.equal(shouldMarkPushed([{ kind: "gone" }]), false)
  })
  it("not for an account with no subscription", () => {
    assert.equal(shouldMarkPushed([]), false)
  })
})

describe("failureLine", () => {
  it("names the device, the day it was turned on, and why", () => {
    assert.equal(
      failureLine({ device: "iPad", createdAt: "2026-12-02T03:04:05.000Z" }, { kind: "failed", reason: "400 x" }),
      "iPad (on since 2026-12-02): 400 x",
    )
    assert.equal(
      failureLine({ device: "iPhone", createdAt: "2026-11-30T20:00:00.000Z" }, { kind: "gone" }),
      "iPhone (on since 2026-12-01): subscription gone, removed",
    )
  })
})
