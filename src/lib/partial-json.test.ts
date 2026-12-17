import { describe, expect, it } from "vitest"

import { parsePartialJson } from "./partial-json"

describe("parsePartialJson", () => {
  it("parses a complete document as is", () => {
    expect(parsePartialJson('{"a":"x","b":[1,2]}')).toEqual({ a: "x", b: [1, 2] })
  })

  it("keeps a string that is still arriving", () => {
    expect(parsePartialJson('{"meaning_zh":"主持人在介')).toEqual({ meaning_zh: "主持人在介" })
  })

  it("closes open arrays and objects", () => {
    expect(parsePartialJson('{"items":[{"surface":"move the')).toEqual({ items: [{ surface: "move the" }] })
  })

  it("drops a key whose value has not started", () => {
    expect(parsePartialJson('{"a":"x","b":')).toEqual({ a: "x" })
    expect(parsePartialJson('{"a":"x","mea')).toEqual({ a: "x" })
    expect(parsePartialJson('{"a":"x",')).toEqual({ a: "x" })
  })

  it("drops a literal or escape cut in half", () => {
    expect(parsePartialJson('{"a":tru')).toEqual({})
    expect(parsePartialJson('{"a":"say \\')).toEqual({ a: "say " })
    expect(parsePartialJson('{"a":"\\u4e')).toEqual({ a: "" })
  })

  it("keeps every character of a string containing braces and quotes", () => {
    expect(parsePartialJson('{"a":"x } ] \\" y')).toEqual({ a: 'x } ] " y' })
  })

  it("returns undefined when nothing parses", () => {
    expect(parsePartialJson("")).toBeUndefined()
    expect(parsePartialJson("{")).toEqual({})
    expect(parsePartialJson("}")).toBeUndefined()
  })
})
