import assert from "node:assert/strict"
import { describe, it } from "node:test"

import { bareExpression } from "./expression-label.ts"

describe("bareExpression", () => {
  it("drops the sth and sb placeholders so an option fits a blank", () => {
    assert.equal(bareExpression("pull off sth"), "pull off")
    assert.equal(bareExpression("take sth on"), "take on")
    assert.equal(bareExpression("put sb off"), "put off")
    assert.equal(bareExpression("allude to sth"), "allude to")
  })

  it("keeps words that are part of the expression", () => {
    assert.equal(bareExpression("get one's foot in the door"), "get one's foot in the door")
    assert.equal(bareExpression("something like that"), "something like that")
    assert.equal(bareExpression("put off"), "put off")
  })

  it("keeps the text when nothing but placeholders is left", () => {
    assert.equal(bareExpression("sth"), "sth")
  })
})
