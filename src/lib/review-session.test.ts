import { describe, expect, it } from "vitest"

import { type PlanItem, type ReviewPlan, SOON_MS } from "./review-plan"
import {
  type GradeFailure,
  NO_TROUBLE,
  RESUMED,
  applyOutcome,
  completeItem,
  currentItem,
  gradingFailed,
  gradingStopOf,
  holdItem,
  questionOf,
  regradesOnResume,
  reviewCounter,
  reviewTodayOf,
  skipForNow,
  startSession,
  tripFuse,
} from "./review-session"
import type { ReviewSentence } from "./review-types"

const ROUND_LIMIT = 25

const NOW = Date.parse("2026-11-14T13:00:00.000Z")

let counter = 0
const newId = () => `id-${++counter}`

const sentence = (source: ReviewSentence["source"], text = "We priced in the risk."): ReviewSentence => ({
  source,
  slug: source === "generated" ? null : "mine",
  episodeName: null,
  text,
  span: "priced in",
  zh: null,
  unitId: source === "own" ? "u1" : null,
})

const item = (key: string, patch: Partial<PlanItem> = {}): PlanItem => ({
  key,
  card: {
    lemmaKey: key,
    senseNo: 1,
    lemmaDisplay: "price in",
    senseZh: "预先计入",
    forms: ["price in", "priced in"],
    isNew: false,
    state: 2,
    rowVersion: 1,
  },
  sentence: sentence("own"),
  own: sentence("own"),
  kind: "translate",
  missing: false,
  generatedId: null,
  graded: null,
  dueAt: null,
  ...patch,
})

const plan = (items: PlanItem[], patch: Partial<ReviewPlan> = {}): ReviewPlan => ({
  sessionId: "2026-11-14",
  limit: ROUND_LIMIT,
  items,
  doneToday: 0,
  newToday: 0,
  carriedOver: 0,
  fuseTripped: false,
  ...patch,
})

describe("review session", () => {
  it("walks the list in order and ends when it is empty", () => {
    let state = startSession(plan([item("a"), item("b")]), newId, NOW)
    expect(currentItem(state, NOW)?.key).toBe("a")
    state = completeItem(state, currentItem(state, NOW)!.attemptId)
    expect(currentItem(state, NOW)?.key).toBe("b")
    state = completeItem(state, currentItem(state, NOW)!.attemptId)
    expect(currentItem(state, NOW)).toBeNull()
    expect(state.doneToday).toBe(2)
  })

  it("keeps a graded answer's attempt id and gives every other item a fresh one", () => {
    const graded = {
      attemptId: "paid",
      answer: "",
      feedback: {},
      mentorGrade: 2 as const,
      textShown: false,
      replays: 0,
    }
    const state = startSession(plan([item("a", { graded }), item("b")]), newId, NOW)
    expect(state.queue[0].attemptId).toBe("paid")
    expect(state.queue[1].attemptId).toMatch(/^id-/)
  })

  it("brings a forgotten card back as a blank to fill once it is due, ahead of time when nothing else is left", () => {
    let state = startSession(plan([item("a"), item("b")]), newId, NOW)
    const done = currentItem(state, NOW)!
    state = completeItem(state, done.attemptId)
    const due = new Date(NOW + 10 * 60_000).toISOString()
    state = applyOutcome(state, done, { key: "a", state: 3, due, suspended: false, rowVersion: 2 }, newId)
    expect(currentItem(state, NOW)?.key).toBe("b")
    state = completeItem(state, currentItem(state, NOW)!.attemptId)
    const again = currentItem(state, NOW)!
    expect(again).toMatchObject({ key: "a", kind: "cloze", repeat: true, card: { rowVersion: 2 } })
    expect(again.attemptId).not.toBe(done.attemptId)
  })

  it.each([
    ["answered wrong, relearning in ten minutes", 3, 10],
    ["answered Hard while learning, back in fifteen minutes", 1, 15],
  ])(
    "asks the last question's repeat at once when %s, and the day is not over until it is answered",
    (_, cardState, wait) => {
      expect(wait * 60_000).toBeLessThan(SOON_MS)
      let state = startSession(plan([item("a")]), newId, NOW)
      const done = currentItem(state, NOW)!
      state = completeItem(state, done.attemptId)
      const due = new Date(NOW + wait * 60_000).toISOString()
      state = applyOutcome(state, done, { key: "a", state: cardState, due, suspended: false, rowVersion: 2 }, newId)
      const repeat = currentItem(state, NOW)
      expect(repeat).toMatchObject({ key: "a", repeat: true })
      const today = { day: "2026-11-14", session: state, plan: "ready" as const, writes: [] }
      expect(reviewTodayOf({ ...today, onScreen: true }).status).toBe("in_progress")
      const finished = completeItem(state, repeat!.attemptId)
      expect(currentItem(finished, NOW)).toBeNull()
      expect(reviewTodayOf({ ...today, session: finished, onScreen: false }).status).toBe("finished")
    },
  )

  it("ends the day at the cap with a repeat left unasked", () => {
    let state = startSession(plan([item("a")], { doneToday: ROUND_LIMIT - 1 }), newId, NOW)
    const done = currentItem(state, NOW)!
    state = completeItem(state, done.attemptId)
    const due = new Date(NOW + 10 * 60_000).toISOString()
    state = applyOutcome(state, done, { key: "a", state: 3, due, suspended: false, rowVersion: 2 }, newId)
    expect(state.queue).toHaveLength(1)
    expect(currentItem(state, NOW)).toBeNull()
    expect(currentItem(state, NOW + 10 * 60_000)).toBeNull()
  })

  it("does not bring back a card that went to review or was suspended", () => {
    let state = startSession(plan([item("a")]), newId, NOW)
    const done = currentItem(state, NOW)!
    state = completeItem(state, done.attemptId)
    const due = new Date(NOW + 86_400_000).toISOString()
    expect(
      applyOutcome(state, done, { key: "a", state: 2, due, suspended: false, rowVersion: 2 }, newId).queue,
    ).toEqual([])
    expect(applyOutcome(state, done, { key: "a", state: 3, due, suspended: true, rowVersion: 2 }, newId).queue).toEqual(
      [],
    )
  })

  it("moves a skipped item to the end", () => {
    let state = startSession(plan([item("a"), item("b")]), newId, NOW)
    state = skipForNow(state, currentItem(state, NOW)!.attemptId)
    expect(state.queue.map(entry => entry.key)).toEqual(["b", "a"])
  })

  it("stops at the daily limit", () => {
    let state = startSession(plan([item("a"), item("b")], { doneToday: ROUND_LIMIT - 1, carriedOver: 3 }), newId, NOW)
    state = completeItem(state, currentItem(state, NOW)!.attemptId)
    expect(currentItem(state, NOW)).toBeNull()
  })

  it("keeps the question on screen when a learning card ahead of it falls due", () => {
    const soon = new Date(NOW + 5 * 60_000).toISOString()
    let state = startSession(
      plan([item("learning", { dueAt: soon, card: { ...item("x").card, state: 1 } }), item("b"), item("c")]),
      newId,
      NOW,
    )
    const shown = currentItem(state, NOW)!
    expect(shown.key).toBe("b")
    state = holdItem(state, shown.attemptId)
    const later = NOW + 10 * 60_000
    expect(currentItem(state, later)?.key).toBe("b")
    state = completeItem(state, shown.attemptId)
    expect(currentItem(state, later)?.key).toBe("learning")
  })

  it("lets go of a skipped question", () => {
    let state = startSession(plan([item("a"), item("b")]), newId, NOW)
    state = holdItem(state, currentItem(state, NOW)!.attemptId)
    state = skipForNow(state, currentItem(state, NOW)!.attemptId)
    expect(currentItem(state, NOW)?.key).toBe("b")
  })

  it("asks a mentor sentence written the night before as it is", () => {
    const written = { ...sentence("generated", "Fear was priced in."), episodeName: null }
    const state = startSession(plan([item("g", { sentence: written, generatedId: "generated:x" })]), newId, NOW)
    const current = currentItem(state, NOW)!
    expect(current.attemptId).toBe("generated:x")
    expect(questionOf(current)).toMatchObject({
      kind: "translate",
      sentence: { source: "generated", text: "Fear was priced in." },
    })
  })

  it("turns translations into blanks, mentor sentences onto the saved one, once the fuse trips, keeping the question shown", () => {
    let state = startSession(
      plan([
        item("a"),
        item("g", { sentence: sentence("generated"), generatedId: "generated:x" }),
        item("c", { kind: "cloze" }),
        item("x", { sentence: { ...sentence("own"), span: "nowhere" }, own: null }),
      ]),
      newId,
      NOW,
    )
    const before = state.queue[0].attemptId
    state = holdItem(state, before)
    state = tripFuse(state, newId)
    expect(currentItem(state, NOW)?.key).toBe("a")
    expect(state.queue.map(entry => [entry.key, entry.kind, entry.sentence?.source])).toEqual([
      ["a", "cloze", "own"],
      ["g", "cloze", "own"],
      ["c", "cloze", "own"],
    ])
    expect(state.queue[1].generatedId).toBeNull()
    expect(state.queue[0].attemptId).not.toBe(before)
    expect(state.carriedOver).toBe(1)
  })

  it("shows a card whose sentence vanished from the captions first, even at the limit", () => {
    const state = startSession(
      plan([item("a"), item("gone", { missing: true, sentence: null, kind: null })], { doneToday: ROUND_LIMIT }),
      newId,
      NOW,
    )
    expect(currentItem(state, NOW)?.key).toBe("gone")
  })
})

describe("a day of cards brought forward", () => {
  const extra = { limit: null, doneToday: ROUND_LIMIT }

  it("asks a learning card at once instead of waiting for its due time", () => {
    const later = new Date(NOW + 86_400_000).toISOString()
    const state = startSession(
      plan([item("learning", { dueAt: later, card: { ...item("x").card, state: 1 } })], extra),
      newId,
      NOW,
    )
    expect(currentItem(state, NOW)?.key).toBe("learning")
  })

  it("asks a forgotten card again without it taking one of the round's places", () => {
    let state = startSession(
      plan(
        ["a", "b", "c", "d", "e"].map(key => item(key)),
        extra,
      ),
      newId,
      NOW,
    )
    let asked = 0
    for (let now = NOW; ; now += 11 * 60_000) {
      const current = currentItem(state, now)
      if (!current) break
      asked++
      state = completeItem(state, current.attemptId)
      if (current.key === "a" && !current.repeat) {
        const due = new Date(now + 10 * 60_000).toISOString()
        state = applyOutcome(state, current, { key: "a", state: 3, due, suspended: false, rowVersion: 2 }, newId)
      }
    }
    expect(asked).toBe(6)
    expect(state.doneToday).toBe(ROUND_LIMIT + 6)
  })
})

describe("reviewCounter", () => {
  it("counts like the corner of the question: the one on screen of the day's total", () => {
    const state = startSession(plan([item("a"), item("b"), item("c")]), newId, NOW)
    expect(reviewCounter(state)).toEqual({ onScreen: 1, total: 3 })
    const later = completeItem(state, currentItem(state, NOW)!.attemptId)
    expect(reviewCounter(later)).toEqual({ onScreen: 2, total: 3 })
    expect(reviewCounter({ ...later, doneToday: 30 })).toEqual({ onScreen: ROUND_LIMIT, total: ROUND_LIMIT })
    expect(reviewCounter({ ...later, limit: null, doneToday: 30 })).toEqual({ onScreen: 31, total: 32 })
  })

  it("leaves out a missing card and has nothing to count on an empty day", () => {
    const state = startSession(plan([item("a"), item("b", { missing: true })]), newId, NOW)
    expect(reviewCounter(state)).toEqual({ onScreen: 1, total: 1 })
    expect(reviewCounter(startSession(plan([]), newId, NOW))).toBeNull()
  })
})

describe("reviewTodayOf", () => {
  const day = "2026-11-14"
  const base = { day, session: null, onScreen: false, plan: null, writes: [] }
  const started = startSession(plan([item("a"), item("b")]), newId, NOW)
  const answered = completeItem(started, currentItem(started, NOW)!.attemptId)
  const done = completeItem(answered, currentItem(answered, NOW)!.attemptId)

  it("says the page is still loading until it has today's round, unless the server says it is being prepared", () => {
    expect(reviewTodayOf(base)).toEqual({
      day,
      status: "loading",
      onScreen: null,
      total: null,
      answered: null,
      unsaved: 0,
      failed: 0,
    })
    expect(reviewTodayOf({ ...base, plan: "preparing" })).toMatchObject({ status: "preparing", total: null })
    expect(reviewTodayOf({ ...base, session: started })).toMatchObject({ status: "loading", total: null })
  })

  it("tells not started from in progress by what has been answered, with the corner's count", () => {
    expect(reviewTodayOf({ ...base, session: started, onScreen: true, plan: "ready" })).toEqual({
      day,
      status: "not_started",
      onScreen: 1,
      total: 2,
      answered: null,
      unsaved: 0,
      failed: 0,
    })
    expect(
      reviewTodayOf({ ...base, session: answered, onScreen: true, plan: "ready", writes: [{ failure: null }] }),
    ).toEqual({ day, status: "in_progress", onScreen: 2, total: 2, answered: null, unsaved: 1, failed: 0 })
  })

  it("is still in progress while answers are saving or failed to save, with no card counted", () => {
    expect(reviewTodayOf({ ...base, session: done, plan: "ready", writes: [{ failure: null }] })).toEqual({
      day,
      status: "in_progress",
      onScreen: null,
      total: 2,
      answered: null,
      unsaved: 1,
      failed: 0,
    })
    expect(
      reviewTodayOf({ ...base, session: done, plan: "ready", writes: [{ failure: "unreachable" }, { failure: null }] }),
    ).toMatchObject({ status: "in_progress", onScreen: null, unsaved: 1, failed: 1 })
  })

  it("is finished once every answer has landed, counting the answers given rather than a total, and has nothing due on a day with nothing to answer", () => {
    expect(reviewTodayOf({ ...base, session: done, plan: "ready" })).toEqual({
      day,
      status: "finished",
      onScreen: null,
      total: null,
      answered: 2,
      unsaved: 0,
      failed: 0,
    })
    const later = { ...done, queue: [{ ...started.queue[0], repeat: true, notBefore: NOW + 3_600_000 }] }
    expect(currentItem(later, NOW)).toBeNull()
    expect(reviewTodayOf({ ...base, session: later, plan: "ready" })).toMatchObject({
      status: "finished",
      total: null,
      answered: 2,
    })
    expect(reviewTodayOf({ ...base, session: startSession(plan([]), newId, NOW), plan: "ready" })).toEqual({
      day,
      status: "none_due",
      onScreen: null,
      total: null,
      answered: null,
      unsaved: 0,
      failed: 0,
    })
  })
})

describe("grading that keeps failing", () => {
  const state = startSession(plan([item("a"), item("b")]), newId, NOW)
  const [first, second] = state.queue
  const failed = (failure: GradeFailure["failure"], patch: Partial<GradeFailure> = {}): GradeFailure => ({
    failure,
    online: true,
    threw: false,
    cause: null,
    ...patch,
  })
  const twice = gradingFailed(
    gradingFailed(NO_TROUBLE, first.attemptId, failed("model")),
    first.attemptId,
    failed("model"),
  )

  it("stops after two failed gradings in a row, on a retry of the same question", () => {
    const once = gradingFailed(NO_TROUBLE, first.attemptId, failed("model"))
    expect(gradingStopOf(once)).toBeNull()
    expect(gradingStopOf(twice)).toBe("mentor")
  })

  it("stops when the question after a skipped one fails too", () => {
    const once = gradingFailed(NO_TROUBLE, first.attemptId, failed("storage"))
    const skipped = skipForNow(state, first.attemptId)
    expect(currentItem(skipped, NOW)?.attemptId).toBe(second.attemptId)
    const again = gradingFailed(once, second.attemptId, failed("unreachable", { threw: true }))
    expect(gradingStopOf(again)).toBe("unreachable")
  })

  it("stops on the first grading the paused database refused", () => {
    expect(gradingStopOf(gradingFailed(NO_TROUBLE, first.attemptId, failed("paused")))).toBe("paused")
  })

  it("starts counting again after a grading that lands", () => {
    expect(gradingStopOf(gradingFailed(NO_TROUBLE, second.attemptId, failed("model")))).toBeNull()
  })

  it("names the cause: offline only when the device is, the server only when the request threw", () => {
    const once = gradingFailed(NO_TROUBLE, first.attemptId, failed("model"))
    const stop = (next: GradeFailure) => gradingStopOf(gradingFailed(once, first.attemptId, next))
    expect(stop(failed("unreachable", { online: false }))).toBe("offline")
    expect(stop(failed("unreachable", { online: false, threw: true }))).toBe("offline")
    expect(stop(failed("unreachable", { threw: true }))).toBe("unreachable")
    expect(stop(failed("unreachable"))).toBe("mentor")
    expect(stop(failed("signed-out"))).toBe("signed-out")
    expect(stop(failed("model"))).toBe("mentor")
    for (const cause of ["credit", "busy", "not-set-up"] as const) expect(stop(failed("model", { cause }))).toBe(cause)
    expect(stop(failed("storage", { cause: "credit" }))).toBe("mentor")
  })

  it("never counts the daily limit or a failure about one question", () => {
    const once = gradingFailed(NO_TROUBLE, first.attemptId, failed("model"))
    for (const failure of ["fuse", "not-set-up", "changed", "no-analysis"] as const) {
      expect(gradingFailed(once, first.attemptId, failed(failure))).toBe(once)
    }
    expect(gradingFailed(NO_TROUBLE, first.attemptId, failed("no-analysis"))).toBe(NO_TROUBLE)
  })

  it("stays stopped whatever the question, until Try again", () => {
    expect(gradingStopOf(twice)).toBe("mentor")
    expect(gradingStopOf(RESUMED)).toBeNull()
  })

  it("goes straight back to the stop when the answer graded again on Try again fails", () => {
    expect(regradesOnResume(twice, first.attemptId)).toBe(true)
    expect(regradesOnResume(twice, second.attemptId)).toBe(false)
    expect(gradingStopOf(gradingFailed(RESUMED, first.attemptId, failed("model", { cause: "busy" })))).toBe("busy")
  })

  it("keeps the day in progress while stopped, never finished", () => {
    const answered = completeItem(state, first.attemptId)
    const base = { day: "2026-11-14", plan: "ready" as const, writes: [], onScreen: false, stopped: true }
    expect(reviewTodayOf({ ...base, session: answered })).toEqual({
      day: "2026-11-14",
      status: "in_progress",
      onScreen: null,
      total: 2,
      answered: null,
      unsaved: 0,
      failed: 0,
    })
    expect(reviewTodayOf({ ...base, session: state })).toMatchObject({ status: "not_started", total: 2 })
    expect(reviewTodayOf({ ...base, session: answered, stopped: false })).toMatchObject({ status: "finished" })
  })
})
