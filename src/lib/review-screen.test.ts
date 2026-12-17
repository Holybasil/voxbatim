import { describe, expect, it } from "vitest"

import { maskedSentence, splitAtSpan } from "./review-screen"

const SENTENCE = "Honestly, you're singing my tune with that plan."

describe("splitAtSpan", () => {
  it("splits a sentence around the span", () => {
    expect(splitAtSpan(SENTENCE, "singing my tune")).toEqual({
      before: "Honestly, you're ",
      span: "singing my tune",
      after: " with that plan.",
    })
  })

  it("finds nothing when the span is not in the sentence", () => {
    expect(splitAtSpan(SENTENCE, "price in")).toBeNull()
  })
})

describe("maskedSentence", () => {
  it("hides the span of a translation question from the captions", () => {
    expect(maskedSentence({ kind: "translate", source: "library", text: SENTENCE, span: "singing my tune" }, [])).toBe(
      "Honestly, you're ____ with that plan.",
    )
  })

  it("hides nothing in a mentor sentence, whose expression is shown", () => {
    expect(
      maskedSentence({ kind: "translate", source: "generated", text: SENTENCE, span: "singing my tune" }, []),
    ).toBeNull()
  })

  it("blanks the expression's own words in a fill-in-the-blank", () => {
    expect(
      maskedSentence({ kind: "cloze", source: "library", text: SENTENCE, span: "singing my tune" }, [
        "sing sb's tune",
        "singing",
        "tune",
      ]),
    ).toBe("Honestly, you're ____ my ____ with that plan.")
  })

  it("follows the screen when the span cannot be found: the whole line for a translation, nothing for a blank", () => {
    expect(maskedSentence({ kind: "translate", source: "library", text: SENTENCE, span: "price in" }, [])).toBe(
      SENTENCE,
    )
    expect(maskedSentence({ kind: "cloze", source: "library", text: SENTENCE, span: "price in" }, [])).toBe("____")
  })
})
