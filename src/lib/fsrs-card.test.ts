import { State } from "ts-fsrs"
import { describe, expect, it } from "vitest"

import { LAPSE_LIMIT, type ReviewGrade, type SchedulerCard, reviveCard, scheduleNext } from "./fsrs-card"

const NOW = new Date("2026-11-14T13:00:00.000Z")
const DAY = 86_400_000
const minutes = (date: Date, from: Date) => Math.round((date.getTime() - from.getTime()) / 60_000)

const reviewedGood = async (gaps: number[]) => {
  const first = await scheduleNext(null, 3, NOW)
  let card: SchedulerCard = { ...first.card, cardId: "fixture" }
  let at = NOW
  for (const [index, gap] of gaps.entries()) {
    at = new Date(at.getTime() + gap * DAY)
    if (index === gaps.length - 1) break
    card = (await scheduleNext(card, 3, at)).card
  }
  return { card, at }
}

const isLearning = (state: State) => state === State.Learning || state === State.Relearning

describe("learning and relearning steps", () => {
  it.each([
    [[4, 12], "12 days"],
    [[4, 30], "30 days"],
    [[4, 28, 87, 272, 300], "300 days"],
  ])("brings a card forgotten after %j back in ten minutes (%s)", async gaps => {
    const { card, at } = await reviewedGood(gaps)
    expect(card.state).toBe(State.Review)
    const forgot = await scheduleNext(card, 1, at)
    expect(forgot.state).toBe(State.Relearning)
    expect(minutes(forgot.due, at)).toBe(10)
  })

  it("brings a new card answered Hard back in fifteen minutes", async () => {
    const hard = await scheduleNext(null, 2, NOW)
    expect(hard.state).toBe(State.Learning)
    expect(minutes(hard.due, NOW)).toBe(15)
  })

  it("never waits more than fifteen minutes in learning or relearning", async () => {
    const waits: number[] = []
    const follow = async (card: SchedulerCard | null, at: Date) => {
      for (const grade of [1, 2, 3, 4] as ReviewGrade[]) {
        const next = await scheduleNext(card, grade, at)
        if (!isLearning(next.state)) continue
        waits.push(minutes(next.due, at))
        for (const again of [1, 2, 3, 4] as ReviewGrade[]) {
          const after = await scheduleNext(next.card, again, next.due)
          if (isLearning(after.state)) waits.push(minutes(after.due, next.due))
        }
      }
    }
    await follow(null, NOW)
    for (let days = 1; days <= 60; days++) {
      const { card, at } = await reviewedGood([4, days])
      await follow(card, at)
    }
    expect(waits.length).toBeGreaterThan(60)
    expect(Math.max(...waits)).toBeLessThanOrEqual(15)
  })
})

describe("scheduleNext", () => {
  it("starts a new card when none is stored", async () => {
    const next = await scheduleNext(null, 3, NOW)
    expect(next.reps).toBe(1)
    expect(next.lapses).toBe(0)
    expect(next.due.getTime()).toBeGreaterThan(NOW.getTime())
  })

  it("brings a forgotten review card back ten minutes later", async () => {
    const learned = await scheduleNext(null, 3, NOW)
    const later = new Date(learned.due.getTime() + 60_000)
    const forgot = await scheduleNext(learned.card, 1, later)
    expect(forgot.lapses).toBe(1)
    expect(minutes(forgot.due, later)).toBe(10)
  })

  it("survives a round trip through JSON, which is how the card is stored", async () => {
    const first = await scheduleNext(null, 3, NOW)
    const revived = reviveCard(JSON.parse(JSON.stringify(first.card)))
    expect(revived).not.toBeNull()
    const second = await scheduleNext(revived, 3, first.due)
    expect(second.reps).toBe(2)
  })

  it("suspends a card the moment it reaches the lapse limit", async () => {
    let at = NOW
    let scheduled = await scheduleNext(null, 3, at)
    for (let lapse = 1; lapse <= LAPSE_LIMIT; lapse++) {
      at = new Date(scheduled.due.getTime() + 60_000)
      scheduled = await scheduleNext(scheduled.card, 3, at)
      at = new Date(scheduled.due.getTime() + 60_000)
      scheduled = await scheduleNext(scheduled.card, 1, at)
      expect(scheduled.lapses).toBe(lapse)
      expect(scheduled.suspended).toBe(lapse >= LAPSE_LIMIT)
    }
  })
})

describe("reviveCard", () => {
  it("rejects anything that is not a stored card", () => {
    expect(reviveCard(null)).toBeNull()
    expect(reviveCard({})).toBeNull()
    expect(reviveCard({ dueAt: "nonsense" })).toBeNull()
  })
})
