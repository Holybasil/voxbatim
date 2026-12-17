import { describe, expect, it } from "vitest"

import { containsForm } from "./library-search"

describe("containsForm", () => {
  it("finds a form only as consecutive whole words", () => {
    expect(containsForm("“Priced in,” he said.", ["price in", "priced in"])).toBe(true)
    expect(containsForm("We priced it in.", ["priced in"])).toBe(false)
    expect(containsForm("Overpriced instead.", ["priced in"])).toBe(false)
    expect(containsForm("Anything.", [" "])).toBe(false)
  })
})
