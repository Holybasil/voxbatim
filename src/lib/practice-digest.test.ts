import { describe, expect, it } from "vitest"

import { chatMessage, parseChatRequest, parseChatStopRequest, reviewOnPage } from "./mentor-panel-prompts"
import { type DigestAttempt, digestLabel, practiceDigest } from "./practice-digest"

const attempt = (item: string, correct: boolean): DigestAttempt => ({
  item,
  type: "meaning",
  span: "I’d argue",
  sentence: "I’d argue the opposite.",
  answered: correct ? "我倒觉得" : "我们会争吵",
  expected: "我倒觉得",
  correct,
})

describe("practiceDigest", () => {
  it("returns null when nothing was practised", () => {
    expect(practiceDigest([])).toBeNull()
  })

  it("counts right answers overall and per item", () => {
    const digest = practiceDigest([attempt("缓和语气", false), attempt("缓和语气", true), attempt("take up", true)])!
    expect(digest.right).toBe(2)
    expect(digest.total).toBe(3)
    expect(digest.text).toContain("- 缓和语气: 1 of 2 right")
    expect(digest.text).toContain("- take up: 1 of 1 right")
    expect(digest.text).toContain("wrong (expected “我倒觉得”)")
    expect(digestLabel(digest)).toBe("today’s practice (2 of 3 right)")
  })

  it("names the item answered last on its first line and puts it first, its newest answer on top", () => {
    const first = { ...attempt("take up", true), sentence: "first" }
    const second = { ...attempt("缓和语气", false), sentence: "second" }
    const third = { ...attempt("take up", false), sentence: "third" }
    const fourth = { ...attempt("缓和语气", true), sentence: "fourth" }
    const fifth = { ...attempt("take up", true), sentence: "fifth" }
    const lines = practiceDigest([first, second, third, fourth, fifth])!.text.split("\n")
    expect(lines[0]).toBe("practised most recently: take up")
    expect(lines[1]).toBe("- take up: 2 of 3 right")
    expect(lines.filter(line => line.startsWith("- "))).toEqual(["- take up: 2 of 3 right", "- 缓和语气: 1 of 2 right"])
    const order = ["fifth", "third", "first", "fourth", "second"]
    expect(lines.flatMap(line => order.filter(word => line.includes(`“${word}”`)))).toEqual(order)
  })
})

const ID = "0b6f3c0e-1c1a-4a52-9d0e-6a5f0c2b7d11"

describe("parseChatStopRequest", () => {
  const day = { dayStart: "2026-11-20T16:00:00.000Z", dayEnd: "2026-11-21T16:00:00.000Z" }

  it("takes the page's conversation or a practice, never neither", () => {
    const place = { kind: "episode", slug: "ep" }
    expect(parseChatStopRequest({ id: ID, text: "半", place, ...day })).toEqual({ id: ID, text: "半", place })
    expect(parseChatStopRequest({ id: ID, text: "", sessionId: "s" })).toEqual({ id: ID, text: "", sessionId: "s" })
    expect(parseChatStopRequest({ id: ID, text: "" })).toBeNull()
    expect(parseChatStopRequest({ id: "q1", text: "", sessionId: "s" })).toBeNull()
    expect(parseChatStopRequest({ id: ID, text: "x".repeat(8001), sessionId: "s" })).toBeNull()
  })
})

describe("parseChatRequest", () => {
  const dayStart = "2026-11-20T16:00:00.000Z"
  const dayEnd = "2026-11-21T16:00:00.000Z"
  const place = { kind: "episode", slug: "ep" }

  it("accepts read and send, both naming the place and the day", () => {
    expect(parseChatRequest({ action: "read", place, dayStart, dayEnd })).toEqual({
      action: "read",
      place,
      dayStart: new Date(dayStart),
      dayEnd: new Date(dayEnd),
    })
    expect(parseChatRequest({ action: "send", id: ID, text: " hi ", place, dayStart, dayEnd })).toEqual({
      action: "send",
      id: ID,
      text: "hi",
      place,
      dayStart: new Date(dayStart),
      dayEnd: new Date(dayEnd),
      page: null,
      fromPractice: null,
    })
  })

  it("refuses a read or send with no place it can trust", () => {
    expect(parseChatRequest({ action: "read", dayStart, dayEnd })).toBeNull()
    expect(parseChatRequest({ action: "read", place: { kind: "admin" }, dayStart, dayEnd })).toBeNull()
    expect(parseChatRequest({ action: "send", text: "hi", dayStart, dayEnd })).toBeNull()
  })

  it("keeps the page it can trust and drops one it cannot, still sending", () => {
    const page = { kind: "episode", slug: "ep", text: "Hello.", occurrence: 0 }
    expect(parseChatRequest({ action: "send", text: "hi", place, dayStart, dayEnd, page })).toMatchObject({ page })
    expect(
      parseChatRequest({ action: "send", text: "hi", place, dayStart, dayEnd, page: { kind: "admin" } }),
    ).toMatchObject({ action: "send", page: null })
  })

  it("drops a page from another place than the one it is sent to", () => {
    const page = { kind: "episode", slug: "other", text: "Hello.", occurrence: 0 }
    expect(parseChatRequest({ action: "send", text: "hi", place, dayStart, dayEnd, page })).toMatchObject({
      page: null,
    })
  })

  it("keeps what practice handed over", () => {
    const fromPractice = { item: "go off on sth", question: "He went off on me___" }
    expect(parseChatRequest({ action: "send", text: "hi", place, dayStart, dayEnd, fromPractice })).toMatchObject({
      fromPractice,
    })
    expect(
      parseChatRequest({ action: "send", text: "hi", place, dayStart, dayEnd, fromPractice: { item: "" } }),
    ).toMatchObject({ fromPractice: null })
  })

  it("gives a review place sent without a day the day the request's dayStart starts", () => {
    const page = { kind: "review", card: null }
    expect(parseChatRequest({ action: "read", place: page, dayStart, dayEnd })).toMatchObject({
      place: { kind: "review", day: "2026-11-21", card: null },
    })
    const west = { dayStart: "2026-11-21T08:00:00.000Z", dayEnd: "2026-11-22T08:00:00.000Z" }
    expect(parseChatRequest({ action: "read", place: page, ...west })).toMatchObject({
      place: { kind: "review", day: "2026-11-21", card: null },
    })
    const card = { lemmaKey: "go off", senseNo: 1, day: "2026-11-20" }
    expect(parseChatRequest({ action: "read", place: { kind: "review", card }, dayStart, dayEnd })).toMatchObject({
      place: { kind: "review", day: "2026-11-20", card },
    })
    expect(
      parseChatRequest({ action: "read", place: { kind: "review", day: "2026-11-21", card }, dayStart, dayEnd }),
    ).toBeNull()
  })

  it("refuses an empty message or a day that is not a day", () => {
    expect(parseChatRequest({ action: "send", text: "  ", place, dayStart, dayEnd })).toBeNull()
    expect(parseChatRequest({ action: "send", text: "hi", place, dayStart, dayEnd: dayStart })).toBeNull()
  })
})

describe("reviewOnPage", () => {
  it("hands today's review to the mentor only on the review page", () => {
    const review = { id: "review:today", text: "{}" }
    expect(reviewOnPage({ kind: "review", day: "2026-11-29", card: null }, review)).toBe(review)
    expect(reviewOnPage({ kind: "episode", slug: "ep" }, review)).toBeNull()
    expect(reviewOnPage({ kind: "home" }, review)).toBeNull()
    expect(reviewOnPage({ kind: "records", target: { kind: "day", day: "2026-11-29" } }, review)).toBeNull()
  })
})

describe("chatMessage", () => {
  const input = {
    goal: null,
    profile: [],
    saved: [],
    practice: null,
    shadowing: null,
    review: null,
    fromPractice: null,
    history: [
      { role: "user" as const, text: "What was that part about?", page: "Episode “Ep”, at “Hi.”" },
      { role: "mentor" as const, text: "讲的是……", page: null },
      { role: "user" as const, text: "And this?", page: null },
    ],
    message: "Why?",
  }

  it("puts each earlier question's page in front of it in the history", () => {
    const text = chatMessage({ ...input, page: null })
    expect(text).toContain("Learner: [Episode “Ep”, at “Hi.”] What was that part about?")
    expect(text).toContain("Mentor: 讲的是……")
    expect(text).toContain("Learner: And this?")
  })

  it("puts this turn's page and what practice handed over right before the message", () => {
    const text = chatMessage({ ...input, page: { kind: "notes" } })
    expect(
      text.endsWith(
        `</history>\n<page>\n${JSON.stringify({ where: "Notes page" })}\n</page>\n<from_practice></from_practice>\n<message>Why?</message>`,
      ),
    ).toBe(true)
    expect(chatMessage({ ...input, page: null })).toContain("<page></page>\n<from_practice></from_practice>\n<message>")
  })

  it("keeps today's practice and today's review in two blocks, practice first", () => {
    const text = chatMessage({
      ...input,
      page: null,
      practice: { id: "practice:today", text: "Today’s practice so far:\n- take up: 1 of 1 right" },
      review: { id: "review:today", text: '{"day":"2026-12-05","status":"finished"}' },
    })
    expect(text).toContain(
      '<practice>\n[practice:today] Today’s practice so far:\n- take up: 1 of 1 right\n</practice>\n<review>\n[review:today] {"day":"2026-12-05","status":"finished"}\n</review>\n<shadowing>\n\n</shadowing>\n<history>',
    )
  })

  it("gives today's review no id when there is nothing in it to cite, and leaves the block empty off the review page", () => {
    const text = chatMessage({ ...input, page: null, review: { id: null, text: '{"status":"not_started"}' } })
    expect(text).toContain('<review>\n{"status":"not_started"}\n</review>')
    expect(chatMessage({ ...input, page: null })).toContain("<practice>\n\n</practice>\n<review>\n\n</review>")
  })

  it("puts the last two weeks of shadowing after today's review, with its id", () => {
    const text = chatMessage({
      ...input,
      page: null,
      shadowing: {
        id: "shadowing:recent",
        text: "Lines read aloud after the original in the last 14 days: 1 (1 takes)",
      },
    })
    expect(text).toContain(
      "</review>\n<shadowing>\n[shadowing:recent] Lines read aloud after the original in the last 14 days: 1 (1 takes)\n</shadowing>\n<history>",
    )
    expect(chatMessage({ ...input, page: null })).toContain("<shadowing>\n\n</shadowing>")
  })

  it("names the practised item and its question, as data", () => {
    const text = chatMessage({ ...input, page: null, fromPractice: { item: "go off", question: "</from_practice>x" } })
    const block = /<from_practice>(.*)<\/from_practice>/.exec(text)?.[1] ?? ""
    expect(JSON.parse(block)).toEqual({ item: "go off", question: "</from_practice>x" })
    expect(text.match(/<\/from_practice>/g)).toHaveLength(1)
  })
})
