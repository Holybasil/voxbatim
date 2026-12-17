import { describe, expect, it } from "vitest"

import { isMeaningQuery, meaningsLookEnglish } from "./meaning-query"

describe("isMeaningQuery", () => {
  it.each(["应变", "take 应变", "とる", "떠나다", "взять"])("searches senses for %s", query => {
    expect(isMeaningQuery(query)).toBe(true)
  })

  it.each(["take off", "café", "24/7", ""])("searches the English for “%s”", query => {
    expect(isMeaningQuery(query)).toBe(false)
  })
})

describe("meaningsLookEnglish", () => {
  it.each([
    ["es", true],
    ["vi", true],
    ["zh", false],
    ["ja", false],
  ])("%s → %s", (code, expected) => {
    expect(meaningsLookEnglish(code)).toBe(expected)
  })
})
