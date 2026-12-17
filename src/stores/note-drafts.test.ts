import { beforeEach, describe, expect, it } from "vitest"

import { draftFor, dropDraft, keepDraft, openDraft, previewDraft, useNoteDrafts } from "./note-drafts"

const note = (id: string, start: number, end: number, body: string) => ({ id, range: { start, end }, body })

const left = (id: string, start: number, end: number, body: string, includes: string[] = [], base = "") => ({
  id,
  slug: "ep-a",
  range: { start, end },
  body,
  base,
  includes,
})

describe("openDraft", () => {
  beforeEach(() => useNoteDrafts.setState({ drafts: {} }))

  it("starts an empty draft under a new id when no note or draft is there", () => {
    const draft = openDraft("ep-a", { start: 3, end: 4 }, [], null, () => "fresh")
    expect(draft).toEqual({ id: "fresh", slug: "ep-a", range: { start: 3, end: 4 }, body: "", base: "", includes: [] })
    expect(draftFor("fresh")).toEqual(draft)
  })

  it("keeps the earliest note it covers and starts from every covered note's words, oldest first", () => {
    const draft = openDraft("ep-a", { start: 1, end: 9 }, [note("old", 1, 2, "One."), note("new", 8, 9, "Two.")], null)
    expect(draft.id).toBe("old")
    expect(draft.body).toBe("One.\n\nTwo.")
    expect(draft.base).toBe(draft.body)
    expect(draft.includes).toEqual(["old", "new"])
  })

  it("brings back unsaved words left on overlapping lines of the same episode", () => {
    keepDraft(left("left", 5, 6, "Typed."))
    const draft = openDraft("ep-a", { start: 6, end: 8 }, [], null, () => "fresh")
    expect(draft).toMatchObject({ id: "left", range: { start: 6, end: 8 }, body: "Typed." })
  })

  it("ignores a draft from another episode or on other lines", () => {
    keepDraft({ ...left("other-ep", 5, 6, "Typed."), slug: "ep-b" })
    keepDraft(left("far", 20, 21, "Far."))
    expect(openDraft("ep-a", { start: 5, end: 6 }, [], null, () => "fresh").body).toBe("")
  })

  it("adds a note it newly reaches to unsaved words, older words first", () => {
    keepDraft(left("left", 5, 6, "Typed."))
    const draft = openDraft("ep-a", { start: 2, end: 6 }, [note("old", 2, 3, "One.")], "left")
    expect(draft).toMatchObject({ id: "old", body: "One.\n\nTyped.", includes: ["old"] })
    expect(draftFor("left")).toBeUndefined()
  })

  it("keeps an edited note's words in its place among the notes it reaches", () => {
    keepDraft(left("n", 6, 7, "N edited.", ["n"], "N."))
    const covered = [note("m", 2, 3, "M."), note("n", 6, 7, "N."), note("k", 9, 9, "K.")]
    const draft = openDraft("ep-a", { start: 2, end: 9 }, covered, "n")
    expect(draft).toMatchObject({ id: "m", body: "M.\n\nN edited.\n\nK.", includes: ["m", "n", "k"] })
  })

  it("prefers the draft being written even when the selection moved off its lines", () => {
    keepDraft(left("older", 7, 8, "Older words."))
    keepDraft(left("current", 5, 6, "Current words."))
    expect(openDraft("ep-a", { start: 7, end: 9 }, [], "current").body).toBe("Current words.")
  })

  it("shows the words once when a note still being saved is reopened", () => {
    keepDraft(left("mine", 5, 6, "Typed.", ["mine"], "Typed."))
    const draft = openDraft("ep-a", { start: 5, end: 6 }, [note("mine", 5, 6, "Typed.")], null)
    expect(draft).toMatchObject({ id: "mine", body: "Typed.", base: "Typed." })
  })

  it("starts again from the notes when the draft left behind had no changes", () => {
    keepDraft(left("old", 2, 3, "Stale.", ["old"], "Stale."))
    expect(openDraft("ep-a", { start: 2, end: 3 }, [note("old", 2, 3, "Saved.")], "old").body).toBe("Saved.")
  })
})

describe("previewDraft", () => {
  beforeEach(() => useNoteDrafts.setState({ drafts: {} }))

  it("gives the words openDraft would start from, without keeping or dropping any draft", () => {
    keepDraft(left("left", 5, 6, "Typed."))
    const before = useNoteDrafts.getState().drafts
    expect(previewDraft("ep-a", { start: 2, end: 6 }, [note("old", 2, 3, "")], "left").body).toBe("Typed.")
    expect(useNoteDrafts.getState().drafts).toBe(before)
  })

  it("finds the same left-behind draft openDraft would, by the draft being written first", () => {
    keepDraft(left("older", 7, 8, "Older words."))
    keepDraft(left("current", 5, 6, ""))
    expect(previewDraft("ep-a", { start: 7, end: 9 }, [], "current").body).toBe("")
    expect(previewDraft("ep-a", { start: 7, end: 9 }, [], null).body).toBe("Older words.")
  })

  it("is empty for lines with no words anywhere", () => {
    expect(previewDraft("ep-a", { start: 1, end: 3 }, [note("bare", 1, 1, "")], null).body).toBe("")
  })
})

describe("dropDraft", () => {
  it("forgets one draft", () => {
    keepDraft(left("a", 0, 0, ""))
    dropDraft("a")
    expect(draftFor("a")).toBeUndefined()
  })
})
