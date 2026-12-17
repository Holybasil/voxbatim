import { describe, expect, it } from "vitest"

import { markFillers } from "./fillers"

const picked = (text: string) =>
  text
    .split(/\s+/)
    .filter(Boolean)
    .filter((_, i) => markFillers(text)[i])

describe("markFillers", () => {
  it("gives one flag per whitespace-separated word", () => {
    expect(markFillers("I often tell it, you know, build a prototype first.")).toHaveLength(10)
  })

  it("picks um, uh, erm and hmm anywhere", () => {
    expect(picked("Um, I think, uh, it works, erm, mostly. Hmm.")).toEqual(["Um,", "uh,", "erm,", "Hmm."])
  })

  it("picks you know after a comma when punctuation follows", () => {
    expect(picked("I often tell it, you know, build a prototype first.")).toEqual(["you", "know,"])
  })

  it("picks you know and I mean at the start of the line", () => {
    expect(picked("You know, it was fine.")).toEqual(["You", "know,"])
    expect(picked("I mean, why not?")).toEqual(["I", "mean,"])
  })

  it("leaves you know and I mean that are part of the sentence", () => {
    expect(picked("Did you know anyone there?")).toEqual([])
    expect(picked("I mean what I say.")).toEqual([])
    expect(picked("And you know what happened.")).toEqual([])
  })

  it("picks like only between commas", () => {
    expect(picked("It was, like, huge.")).toEqual(["like,"])
    expect(picked("I like it.")).toEqual([])
    expect(picked("Things like, this one.")).toEqual([])
  })

  it("picks the first of two words repeated side by side", () => {
    expect(picked("And they, they said no.")).toEqual(["they,"])
    expect(picked("It is the the best.")).toEqual(["the"])
  })

  it("leaves a sentence with none alone", () => {
    expect(markFillers("I don't want to do it.").every(flag => !flag)).toBe(true)
  })
})
