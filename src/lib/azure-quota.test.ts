import { describe, expect, it } from "vitest"

import { daysUntilQuotaResets, quotaMessage } from "./azure-quota"

const at = (iso: string) => Date.parse(iso)

describe("daysUntilQuotaResets", () => {
  it("counts to the next 30-day boundary from 2026-12-03", () => {
    expect(daysUntilQuotaResets(at("2026-12-04T09:00:00Z"))).toBe(29)
    expect(daysUntilQuotaResets(at("2027-01-01T12:00:00Z"))).toBe(1)
  })

  it("starts a fresh cycle on the boundary itself", () => {
    expect(daysUntilQuotaResets(at("2027-01-02T00:00:00Z"))).toBe(30)
    expect(daysUntilQuotaResets(at("2027-01-02T00:00:01Z"))).toBe(30)
    expect(daysUntilQuotaResets(at("2027-01-31T23:00:00Z"))).toBe(1)
  })
})

describe("quotaMessage", () => {
  it("says tomorrow for one day and the count otherwise", () => {
    expect(quotaMessage(1)).toBe("Free scoring used up. Back tomorrow.")
    expect(quotaMessage(4)).toBe("Free scoring used up. Back in 4 days.")
  })
})
