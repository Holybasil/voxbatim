import { describe, expect, it } from "vitest"

import { lemmaDiff } from "./lemma-diff"
import { diffText } from "./text-diff"

describe("lemmaDiff", () => {
  it("marks only the added words when both cards show a different lemma", () => {
    const shown = lemmaDiff("on steady rotation", "on rotation", "keep sb/sth on rotation")
    expect(shown).toEqual({ from: "on rotation", to: "keep sb/sth on rotation" })
    expect(diffText(shown!.from!, shown!.to!)).toEqual([
      { kind: "added", text: "keep sb/sth " },
      { kind: "same", text: "on rotation" },
    ])
  })

  it("adds the whole lemma when only the updated card shows one", () => {
    expect(lemmaDiff("said", "said", "said sth")).toEqual({ from: null, to: "said sth" })
  })

  it("removes the whole lemma when only the original card shows one", () => {
    expect(lemmaDiff("said", "say", "Said")).toEqual({ from: "say", to: null })
  })

  it("marks nothing when the lemmas differ only in case", () => {
    expect(lemmaDiff("rotation", "On Rotation", "on rotation")).toEqual({ from: "On Rotation", to: "On Rotation" })
  })

  it("shows nothing when neither card shows a lemma", () => {
    expect(lemmaDiff("said", "Said", "said")).toEqual({ from: null, to: null })
  })
})
