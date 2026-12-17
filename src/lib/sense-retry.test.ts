import { afterEach, describe, expect, it, vi } from "vitest"

import { SENSE_RETRY_AFTER_MS, needsSenseRetry } from "@/lib/sense-retry"
import type { Unit } from "@/lib/units-store"

const NOW = Date.parse("2026-11-24T12:00:00.000Z")

const unit = (sensePending: boolean, ageMs: number) =>
  ({ sensePending, createdAt: new Date(NOW - ageMs).toISOString() }) as Unit

describe("needsSenseRetry", () => {
  it("asks again only for an expression still waiting ten minutes after it was saved", () => {
    expect(needsSenseRetry([unit(true, SENSE_RETRY_AFTER_MS)], NOW)).toBe(true)
    expect(needsSenseRetry([unit(true, SENSE_RETRY_AFTER_MS - 1)], NOW)).toBe(false)
  })

  it("leaves an expression whose meaning is already settled", () => {
    expect(needsSenseRetry([unit(false, SENSE_RETRY_AFTER_MS * 10)], NOW)).toBe(false)
    expect(needsSenseRetry([], NOW)).toBe(false)
  })
})

describe("retrySensesOnce", () => {
  const fresh = async () => {
    vi.resetModules()
    return import("@/lib/sense-retry")
  }

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it("asks the server once a visit, however often it is called", async () => {
    const asked = vi.fn(async () => ({ ok: true }) as Response)
    vi.stubGlobal("fetch", asked)
    const { retrySensesOnce } = await fresh()

    await Promise.all([retrySensesOnce(), retrySensesOnce()])
    await retrySensesOnce()

    expect(asked).toHaveBeenCalledTimes(1)
    expect(asked.mock.calls[0]).toEqual(["/api/units/senses", expect.objectContaining({ method: "POST" })])
  })

  it("stays silent when the server cannot be reached, and does not ask again", async () => {
    const asked = vi.fn(async () => {
      throw new TypeError("Failed to fetch")
    })
    vi.stubGlobal("fetch", asked)
    const { retrySensesOnce } = await fresh()

    await expect(retrySensesOnce()).resolves.toBeUndefined()
    await retrySensesOnce()

    expect(asked).toHaveBeenCalledTimes(1)
  })
})
