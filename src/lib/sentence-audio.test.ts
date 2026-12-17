import { describe, expect, it } from "vitest"

import { type SentenceRow, findArrival, findSentenceByStart, findSentenceWindow, shortestStart } from "./sentence-audio"

const rows: SentenceRow[] = [
  { startTime: "00:00:01.000", endTime: "00:00:03.500", text: "Hello everybody." },
  { startTime: "00:00:03.500", endTime: "00:00:07.250", text: "Welcome back to the show." },
  { startTime: "00:01:00.000", endTime: "00:01:00.400", text: "Yeah." },
  { startTime: "01:02:03.400", endTime: "01:02:05.000", text: "Yeah." },
]

describe("findSentenceWindow", () => {
  it("finds a sentence by its own text and converts both timestamps", () => {
    expect(findSentenceWindow(rows, "Welcome back to the show.")).toEqual({
      ok: true,
      index: 1,
      startSeconds: 3.5,
      endSeconds: 7.25,
      ambiguous: false,
    })
  })

  it("reads hours, not just minutes", () => {
    // transToSeconds parses from the tail, so an episode past the hour is where a front-first
    // parser would silently misalign. The one place this module could inherit that bug.
    const window = findSentenceWindow([{ startTime: "01:02:03.400", endTime: "01:02:05.000", text: "Late." }], "Late.")
    expect(window).toMatchObject({ ok: true, startSeconds: 3723.4 })
  })

  it("reports a sentence that is no longer in the captions", () => {
    // The orphan case. It is the only thing that disables the control, so it must never be
    // confused with a sentence that simply has not been fetched yet.
    expect(findSentenceWindow(rows, "A line that was re-split away.")).toEqual({ ok: false, reason: "missing" })
    expect(findSentenceWindow([], "Anything.")).toEqual({ ok: false, reason: "missing" })
  })

  it("matches exactly — no trimming, no case folding, no partial match", () => {
    expect(findSentenceWindow(rows, "Welcome back to the show")).toEqual({ ok: false, reason: "missing" })
    expect(findSentenceWindow(rows, " Welcome back to the show. ")).toEqual({ ok: false, reason: "missing" })
    expect(findSentenceWindow(rows, "welcome back to the show.")).toEqual({ ok: false, reason: "missing" })
  })

  it("takes the first of a repeated sentence and says that it did", () => {
    expect(findSentenceWindow(rows, "Yeah.")).toEqual({
      ok: true,
      index: 2,
      startSeconds: 60,
      endSeconds: 60.4,
      ambiguous: true,
    })
  })

  it("takes the nth occurrence, counted from 0", () => {
    expect(findSentenceWindow(rows, "Yeah.", 1)).toEqual({
      ok: true,
      index: 3,
      startSeconds: 3723.4,
      endSeconds: 3725,
      ambiguous: true,
    })
    expect(findSentenceWindow(rows, "Yeah.", 0)).toMatchObject({ index: 2 })
  })

  it("falls back to the first occurrence when n is past the last one", () => {
    expect(findSentenceWindow(rows, "Yeah.", 2)).toMatchObject({ ok: true, index: 2 })
    expect(findSentenceWindow(rows, "Hello everybody.", 5)).toMatchObject({ ok: true, index: 0 })
  })

  it("ignores rows with no timestamps rather than throwing on them", () => {
    // A trailing newline in index.csv parses as an empty row; transToSeconds(undefined) throws,
    // and nothing on this path is allowed to throw.
    const withBlank = [...rows, { startTime: "", endTime: "", text: "" } as SentenceRow]
    expect(() => findSentenceWindow(withBlank, "")).not.toThrow()
    expect(findSentenceWindow(withBlank, "")).toEqual({ ok: false, reason: "missing" })
  })
})

const row = (text: string, second: number): SentenceRow => ({
  startTime: `00:00:${String(second).padStart(2, "0")}.000`,
  endTime: `00:00:${String(second + 1).padStart(2, "0")}.000`,
  text,
})

describe("findSentenceByStart", () => {
  const lines = [
    row("So we started doing it every week.", 1),
    row("So we started doing items in a list.", 2),
    row("Short one.", 3),
  ]

  it("matches the start on whole words only", () => {
    expect(findSentenceByStart(lines, "So we started doing it")).toMatchObject({ ok: true, index: 0 })
    expect(findSentenceByStart(lines, "So we started doing items")).toMatchObject({ ok: true, index: 1 })
  })

  it("matches a whole line given whole", () => {
    expect(findSentenceByStart(lines, "Short one.")).toMatchObject({ ok: true, index: 2 })
  })

  it("does not match a start that ends mid-word", () => {
    expect(findSentenceByStart(lines, "So we started doing ite")).toEqual({ ok: false, reason: "missing" })
  })

  it("reports a start no line has any more", () => {
    expect(findSentenceByStart(lines, "And then we stopped")).toEqual({ ok: false, reason: "missing" })
  })

  it("takes the nth line with that start", () => {
    expect(findSentenceByStart(lines, "So we started doing", 1)).toMatchObject({ ok: true, index: 1 })
  })
})

describe("shortestStart", () => {
  it("takes five words when they are unique", () => {
    const lines = [row("One two three four five six seven.", 1), row("Something else entirely here now.", 2)]
    expect(shortestStart(lines, 0)).toEqual({ from: "One two three four five", n: 0 })
  })

  it("adds words until no other line starts the same way", () => {
    const lines = [row("I think that is the right call for us.", 1), row("I think that is the wrong call.", 2)]
    expect(shortestStart(lines, 0)).toEqual({ from: "I think that is the right", n: 0 })
    expect(shortestStart(lines, 1)).toEqual({ from: "I think that is the wrong", n: 0 })
  })

  it("takes a line shorter than five words whole", () => {
    expect(shortestStart([row("Yes, exactly.", 1)], 0)).toEqual({ from: "Yes, exactly.", n: 0 })
  })

  it("counts the occurrence of a line said more than once", () => {
    const lines = [row("Yeah.", 1), row("No.", 2), row("Yeah.", 3)]
    expect(shortestStart(lines, 0)).toEqual({ from: "Yeah.", n: 0 })
    expect(shortestStart(lines, 2)).toEqual({ from: "Yeah.", n: 1 })
  })

  it("counts the occurrence when a whole line is the start of a longer one", () => {
    const lines = [
      row("Right, so that is it.", 1),
      row("Right, so that is it. Okay.", 2),
      row("Right, so that is it.", 3),
    ]
    expect(findSentenceByStart(lines, shortestStart(lines, 2).from, shortestStart(lines, 2).n)).toMatchObject({
      index: 2,
    })
  })
})

describe("findArrival", () => {
  const lines = [row("Hello there, how are you doing today?", 1), row("Yeah.", 2)]

  it("asks for nothing without a sentence or a start", () => {
    expect(findArrival(lines, { sentence: null, from: null, n: 0 })).toBeNull()
  })

  it("matches a sentence exactly and a start by its words", () => {
    expect(findArrival(lines, { sentence: "Yeah.", from: null, n: 0 })).toMatchObject({ index: 1 })
    expect(findArrival(lines, { sentence: "Hello there", from: null, n: 0 })).toEqual({ ok: false, reason: "missing" })
    expect(findArrival(lines, { sentence: null, from: "Hello there, how", n: 0 })).toMatchObject({ index: 0 })
  })
})
