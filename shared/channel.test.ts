import assert from "node:assert/strict"
import { describe, it } from "node:test"

import { slugifyChannel } from "./channel.ts"

describe("slugifyChannel", () => {
  it("makes a URL-safe slug from a display name", () => {
    assert.equal(slugifyChannel("The Psychology of your 20s"), "the-psychology-of-your-20s")
    assert.equal(
      slugifyChannel("Think Fast, Talk Smart: Communication Techniques"),
      "think-fast-talk-smart-communication-techniques",
    )
  })

  it("drops apostrophes rather than turning them into separators", () => {
    // "Emma's Show" must not become "emma-s-show".
    assert.equal(slugifyChannel("Emma's Show"), "emmas-show")
    assert.equal(slugifyChannel("Emma’s Show"), "emmas-show")
  })

  it("does not leave leading or trailing separators", () => {
    assert.equal(slugifyChannel("  !! A Show !!  "), "a-show")
  })

  it("returns an empty string for anything that is not a name", () => {
    assert.equal(slugifyChannel(undefined), "")
    assert.equal(slugifyChannel(42 as never), "")
    assert.equal(slugifyChannel("!!!"), "")
  })
})
