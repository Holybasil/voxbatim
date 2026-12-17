import assert from "node:assert/strict"
import { describe, it } from "node:test"

import { channelSlugFor } from "./channel.mjs"

const entry = (over = {}) => ({
  slug: "an-episode",
  name: "An episode",
  imageURL: "/podcast-folder/an-episode/index.jpg",
  date: "5/14/2026",
  publisher: "A Show",
  channelSlug: "a-show",
  ...over,
})

describe("channelSlugFor", () => {
  it("derives a slug when the channel is new", () => {
    assert.equal(channelSlugFor("A Brand New Show", []), "a-brand-new-show")
  })

  it("reuses what the channel is already filed as", () => {
    /*
     * The whole reason this function exists. Deriving fresh every time keys on the display string,
     * so one rename splits a channel in two — the back catalogue on one URL, everything new on
     * another, with nothing reporting it.
     */
    const list = [entry({ publisher: "A Show", channelSlug: "legacy-hand-edited-slug" })]
    assert.equal(channelSlugFor("A Show", list), "legacy-hand-edited-slug")
  })

  it("survives a cosmetic rename that slugifies the same", () => {
    // A changed apostrophe or trailing space is not a new show.
    const list = [entry({ publisher: "Emma's Show", channelSlug: "emmas-show" })]
    assert.equal(channelSlugFor("Emma’s Show", list), "emmas-show")
  })

  it("treats a genuine rename as a new channel", () => {
    /*
     * Honest rather than clever: nothing in the feed says "Show A" and "Show B" are the same show,
     * and guessing would merge unrelated ones. Fixing it is a hand edit of one field.
     */
    const list = [entry({ publisher: "Show A", channelSlug: "show-a" })]
    assert.equal(channelSlugFor("Show B", list), "show-b")
  })

  it("ignores entries that predate the field", () => {
    const list = [{ publisher: "A Show" }]
    assert.equal(channelSlugFor("A Show", list), "a-show")
  })
})
