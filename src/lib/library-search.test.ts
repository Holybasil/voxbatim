import { describe, expect, it } from "vitest"

import { containsForm, mentionsForm } from "./library-search"

describe("containsForm", () => {
  it("finds a form only as consecutive whole words", () => {
    expect(containsForm("“Priced in,” he said.", ["price in", "priced in"])).toBe(true)
    expect(containsForm("We priced it in.", ["priced in"])).toBe(false)
    expect(containsForm("Overpriced instead.", ["priced in"])).toBe(false)
    expect(containsForm("Anything.", [" "])).toBe(false)
  })
})

describe("mentionsForm", () => {
  it("finds a form written against Chinese with no spaces, or in quotes", () => {
    expect(mentionsForm("和go after有什么区别", ["go after sth", "go after"])).toBe(true)
    expect(mentionsForm("我存过“hunch”吗", ["a hunch", "hunch"])).toBe(true)
    expect(mentionsForm("‘hunch’和'go after'呢", ["hunch"])).toBe(true)
    expect(mentionsForm("‘hunch’和'go after'呢", ["go after"])).toBe(true)
  })

  it("finds a form that has punctuation of its own, whichever apostrophe it is written with", () => {
    expect(mentionsForm("我存过quote, unquote吗", ["quote, unquote"])).toBe(true)
    expect(mentionsForm("don’t mind是什么意思", ["don't mind"])).toBe(true)
  })

  it("never joins words that other text stands between", () => {
    expect(mentionsForm("go和after的区别", ["go after"])).toBe(false)
    expect(mentionsForm("Do I say go? After that", ["go after"])).toBe(false)
  })

  it("does not match inside a longer word or a single word of a form", () => {
    expect(mentionsForm("better还是best", ["bet"])).toBe(false)
    expect(mentionsForm("Is this worth learning?", ["not even worth sb's time"])).toBe(false)
  })
})
