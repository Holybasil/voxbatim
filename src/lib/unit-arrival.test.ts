import { describe, expect, it } from "vitest"

import { arrivalGone, awaitArrival, settleArrival } from "@/lib/unit-arrival"

const holding =
  (...ids: string[]) =>
  (unitId: string) =>
    ids.includes(unitId)

const goneUnless =
  (...ids: string[]) =>
  (unitId: string) =>
    !ids.includes(unitId)

const never = () => false

describe("settleArrival", () => {
  it("marks an awaited arrival gone when the pull answers without it", () => {
    expect(settleArrival(awaitArrival("u1"), goneUnless("u2"))).toEqual({ unitId: "u1", gone: true })
  })

  it("keeps an awaited arrival when the pull still holds it", () => {
    expect(settleArrival(awaitArrival("u1"), goneUnless("u1"))).toEqual({ unitId: "u1", gone: false })
  })

  it("keeps an awaited arrival when the pull can't tell", () => {
    expect(settleArrival(awaitArrival("u1"), never)).toEqual({ unitId: "u1", gone: false })
  })

  it("settles only once, so a later pull changes nothing", () => {
    const kept = settleArrival(awaitArrival("u1"), goneUnless("u1"))
    expect(settleArrival(kept, goneUnless())).toBe(kept)
    const unsure = settleArrival(awaitArrival("u1"), never)
    expect(settleArrival(unsure, goneUnless())).toBe(unsure)
    const gone = settleArrival(awaitArrival("u1"), goneUnless())
    expect(settleArrival(gone, goneUnless("u1"))).toBe(gone)
  })

  it("leaves no arrival as none", () => {
    expect(settleArrival(null, goneUnless())).toBeNull()
  })
})

describe("arrivalGone", () => {
  it("is true only for a settled gone arrival the list no longer holds", () => {
    expect(arrivalGone({ unitId: "u1", gone: true }, holding())).toBe(true)
    expect(arrivalGone({ unitId: "u1", gone: true }, holding("u1"))).toBe(false)
    expect(arrivalGone({ unitId: "u1", gone: false }, holding())).toBe(false)
    expect(arrivalGone(awaitArrival("u1"), holding())).toBe(false)
    expect(arrivalGone(null, holding())).toBe(false)
  })
})
