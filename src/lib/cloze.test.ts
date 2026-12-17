import { describe, expect, it } from "vitest"

import { clozeParts } from "../../shared/review.ts"
import { allowedTypos, gradeBlank, gradeCloze } from "./cloze"

const FORMS = ["price in", "priced in", "pricing in", "prices in"]

describe("gradeBlank", () => {
  it("folds case, curly apostrophes and outer whitespace", () => {
    expect(gradeBlank("  Priced  In ", "priced in", FORMS)).toBe("exact")
    expect(gradeBlank("we’d", "we'd", [])).toBe("exact")
  })

  it("calls another form of the expression a form error before considering it a typo", () => {
    expect(gradeBlank("price in", "priced in", FORMS)).toBe("form")
  })

  it("allows one typo from four letters and two from eight, none below four", () => {
    expect(allowedTypos("off")).toBe(0)
    expect(gradeBlank("of", "off", [])).toBe("wrong")
    expect(gradeBlank("prized in", "priced in", FORMS)).toBe("spelling")
    expect(gradeBlank("downtrun", "downturn", [])).toBe("spelling")
    expect(gradeBlank("dowturm", "downturn", [])).toBe("spelling")
    expect(gradeBlank("dxwtrxx", "downturn", [])).toBe("wrong")
  })

  it("calls a different word wrong, and an empty answer wrong", () => {
    expect(gradeBlank("paid in", "priced in", FORMS)).toBe("wrong")
    expect(gradeBlank("", "priced in", FORMS)).toBe("wrong")
  })
})

describe("gradeCloze", () => {
  it("takes the worst blank and maps it to a grade", () => {
    const parts = clozeParts("You took it off.", "took it off", ["take off", "took off"])!
    expect(gradeCloze(["took", "off"], parts, ["take off", "took off"]).grade).toBe(3)
    expect(gradeCloze(["take", "off"], parts, ["take off", "took off"])).toMatchObject({ outcome: "form", grade: 2 })
    expect(gradeCloze(["took", "on"], parts, ["take off", "took off"])).toMatchObject({ outcome: "wrong", grade: 1 })
  })
})
