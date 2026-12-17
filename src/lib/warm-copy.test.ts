import { describe, expect, it } from "vitest"

import type { Me } from "./me"
import { WARM, type WarmKey, pickLine, voiceOf, warmLine } from "./warm-copy"

const me: Me = { sub: "s", email: "e", name: "n", picture: "" }

const days = (from: string, count: number) =>
  Array.from({ length: count }, (_, i) =>
    new Date(Date.parse(`${from}T00:00:00Z`) + i * 86_400_000).toISOString().slice(0, 10),
  )

describe("voiceOf", () => {
  it("gives every signed-in account the mentor and everyone else the neutral voice", () => {
    expect(voiceOf({ status: "signed-in", me })).toBe("mentor")
    expect(voiceOf({ status: "signed-out" })).toBe("neutral")
    expect(voiceOf({ status: "unknown" })).toBe("neutral")
  })
})

describe("pickLine", () => {
  const pool = ["a", "b", "c"]

  it("picks the same line all day", () => {
    expect(pickLine(pool, "2026-12-01")).toBe(pickLine(pool, "2026-12-01"))
  })

  it("changes line across a week of days when the pool has more than one", () => {
    expect(new Set(days("2026-12-01", 7).map(day => pickLine(pool, day))).size).toBeGreaterThan(1)
  })

  it("always picks the only line of a one-line pool", () => {
    for (const day of days("2026-12-01", 7)) expect(pickLine(["only"], day)).toBe("only")
  })
})

describe("WARM", () => {
  const keys = Object.keys(WARM) as WarmKey[]

  it("never has the neutral voice speak as I", () => {
    for (const key of keys) for (const line of WARM[key].neutral) expect(line).not.toMatch(/\bI\b|\bI’/)
  })

  it("has no em dash and no empty pool", () => {
    for (const key of keys) {
      for (const voice of ["mentor", "neutral"] as const) {
        expect(WARM[key][voice].length).toBeGreaterThan(0)
        for (const line of WARM[key][voice]) expect(line).not.toContain("—")
      }
    }
  })

  it("rotates a line from the voice's own pool", () => {
    for (const day of days("2026-12-01", 5)) {
      expect(WARM.notesEmpty.mentor).toContain(warmLine("notesEmpty", "mentor", day))
      expect(WARM.notesEmpty.neutral).toContain(warmLine("notesEmpty", "neutral", day))
    }
  })
})
