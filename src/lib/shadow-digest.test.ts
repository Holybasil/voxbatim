import { describe, expect, it } from "vitest"

import cases from "../../shared/shadow-cases.json"
import { type ShadowRawWord, type ShadowRow, type ShadowWord, type ShadowWordScore } from "../../shared/shadow.ts"
import { cardPractice, digestShadow, lastTakeAt, readLines, shadowingText } from "./shadow-digest"

type Spec = (string | number)[][] | "Omission" | null

const score = (spec: Spec): ShadowWordScore | null => {
  if (spec === null) return null
  if (spec === "Omission") return { accuracy: 0, error: "Omission", phonemes: [] }
  const phonemes = spec.map(([phoneme, accuracy]) => ({ phoneme: String(phoneme), accuracy: Number(accuracy) }))
  const accuracy = Math.round(phonemes.reduce((sum, p) => sum + p.accuracy, 0) / phonemes.length)
  return { accuracy, error: "None", phonemes }
}

const word = ([text, lit, learner, original, filler = false]: unknown[]): ShadowWord => ({
  text: String(text),
  filler: filler === true,
  learner: score(learner as Spec),
  original: score(original as Spec),
  lit: lit === true,
})

const rawWord = ([Word, ErrorType, phonemes, syllables]: unknown[]): ShadowRawWord => ({
  Word: String(Word),
  ErrorType: String(ErrorType),
  Phonemes: (phonemes as [string, number, string][]).map(([Phoneme, AccuracyScore, spoken]) => ({
    Phoneme,
    AccuracyScore,
    NBestPhonemes: [
      { Phoneme: spoken, Score: 100 },
      { Phoneme: "zh", Score: 1 },
    ],
  })),
  Syllables: (syllables as [string, string, number][]).map(([Syllable, Grapheme, AccuracyScore]) => ({
    Syllable,
    Grapheme,
    AccuracyScore,
  })),
})

const row = (entry: (typeof cases.digest)[number]["rows"][number]): ShadowRow => ({
  day: entry.day,
  at: entry.at,
  slug: entry.slug,
  sentence: entry.sentence,
  score: entry.score,
  words: (entry.words as unknown[][]).map(word),
  rawWords: "rawWords" in entry && entry.rawWords ? (entry.rawWords as unknown[][]).map(rawWord) : null,
})

describe("digestShadow (shared/shadow-cases.json)", () => {
  it.each(cases.digest)("$name", entry => {
    expect(digestShadow(entry.rows.map(row))).toEqual(entry.out)
  })

  it("is empty for no takes and carries no score", () => {
    expect(digestShadow([])).toEqual({ lines: 0, takes: 0, lineDays: 0, clean: 0, words: [] })
    expect(JSON.stringify(digestShadow(cases.digest[0].rows.map(row)))).not.toMatch(/score|accuracy/)
  })
})

describe("readLines", () => {
  it("lists each line, latest first, with its takes, the words not clear in its last take and the ones got right by then", () => {
    expect(readLines(cases.digest[0].rows.map(row))).toEqual([
      { sentence: "Um, the candidate left.", at: "2026-12-05T02:05:00.000Z", takes: 1, last: [], fixed: [] },
      { sentence: "The manager left.", at: "2026-12-05T02:03:00.000Z", takes: 1, last: ["the", "manager"], fixed: [] },
      {
        sentence: "A strong candidate would win.",
        at: "2026-12-05T02:02:00.000Z",
        takes: 3,
        last: [],
        fixed: ["candidate"],
      },
    ])
  })

  it("keeps a word still wrong at the last take out of the ones got right", () => {
    expect(readLines(cases.digest[2].rows.map(row))).toEqual([
      { sentence: "Get us.", at: "2026-12-08T02:03:00.000Z", takes: 4, last: ["get"], fixed: ["us"] },
    ])
  })
})

describe("cardPractice", () => {
  const rows = () => cases.digest[0].rows.map(row)

  it("counts a Shadowing card word's lines and takes today, and the takes it was not clear in, latest first", () => {
    expect(
      cardPractice(rows(), [
        { word: "candidate", slug: "ep-a", sentence: "A strong candidate would win." },
        { word: "manager", slug: "ep-a", sentence: "The manager left." },
        { word: "candidate", slug: "ep-b", sentence: "A strong candidate would win." },
      ]),
    ).toEqual([
      { word: "manager", lines: 1, takes: 1, dark: 1, at: "2026-12-05T02:03:00.000Z" },
      { word: "candidate", lines: 1, takes: 3, dark: 2, at: "2026-12-05T02:02:00.000Z" },
    ])
  })

  it("counts a line once when two weeks' cards carry the same word and line", () => {
    const line = { word: "manager", slug: "ep-a", sentence: "The manager left." }
    expect(cardPractice(rows(), [line, { ...line }])).toEqual([
      { word: "manager", lines: 1, takes: 1, dark: 1, at: "2026-12-05T02:03:00.000Z" },
    ])
  })

  it("lists a card word read clear every time, and leaves out cards not read and cut-off takes", () => {
    expect(
      cardPractice(rows(), [
        { word: "candidate", slug: "ep-b", sentence: "Um, the candidate left." },
        { word: "six", slug: "ep-a", sentence: "One two three four five six." },
        { word: "win", slug: "ep-z", sentence: "Nobody read this." },
      ]),
    ).toEqual([{ word: "candidate", lines: 1, takes: 1, dark: 0, at: "2026-12-05T02:05:00.000Z" }])
  })
})

describe("lastTakeAt", () => {
  it("is the newest take that was not cut off, or null", () => {
    expect(lastTakeAt(cases.digest[0].rows.map(row))).toBe("2026-12-05T02:05:00.000Z")
    expect(lastTakeAt(cases.digest[0].rows.slice(0, 5).map(row))).toBe("2026-12-05T02:03:00.000Z")
    expect(lastTakeAt([])).toBeNull()
  })
})

const todayPart = (text: string | null) => {
  const lines = (text ?? "").split("\n")
  return lines.slice(
    lines.findIndex(line => line.startsWith("today:")),
    lines.findIndex(line => line.startsWith("Lines read aloud")),
  )
}

describe("shadowingText", () => {
  const word = {
    word: "candidate",
    takes: 4,
    dark: 3,
    kind: "dropped" as const,
    sound: "dɪ",
    say: "kæn·dɪ·deɪt",
    said: "kæn·deɪt",
    fixed: 1,
    still: 0,
  }

  it("says which words and sounds went wrong and whether a later take fixed them, with no score", () => {
    const text = shadowingText(
      {
        lines: 5,
        takes: 9,
        lineDays: 6,
        clean: 2,
        words: [word, { ...word, word: "the", kind: "unheard", sound: null, say: null, said: null, dark: 2, fixed: 0 }],
      },
      { digest: { lines: 0, takes: 0, lineDays: 0, clean: 0, words: [] }, lines: [], cards: [], minutesAgo: null },
    )
    expect(text).toBe(
      [
        "today: nothing read aloud yet",
        "Lines read aloud after the original in the last 14 days: 5 (9 takes)",
        "best take of a line each day with every word clear: 2 of 6",
        "words not read well, most often first:",
        "- candidate: 3 of 4 takes not read well — the syllable “dɪ” dropped: came out as “kæn·deɪt” for “kæn·dɪ·deɪt”; a later take of the same line got it right in 1 line(s)",
        "words left out in some takes: the (2 of 4)",
      ].join("\n"),
    )
    expect(text).not.toMatch(/score|%/)
  })

  it("sets today's takes apart, with how long ago the last one was", () => {
    const text = shadowingText(
      { lines: 5, takes: 9, lineDays: 6, clean: 2, words: [word] },
      {
        digest: { lines: 2, takes: 4, lineDays: 2, clean: 1, words: [{ ...word, dark: 2 }] },
        lines: [
          { sentence: "A candidate.", at: "2026-12-14T01:00:00.000Z", takes: 3, last: ["candidate"], fixed: [] },
          { sentence: "I'm curious.", at: "2026-12-14T00:58:00.000Z", takes: 1, last: [], fixed: ["curious"] },
        ],
        cards: [
          { word: "know", lines: 3, takes: 6, dark: 0, at: "2026-12-14T01:00:00.000Z" },
          { word: "candidate", lines: 1, takes: 3, dark: 2, at: "2026-12-14T00:58:00.000Z" },
        ],
        minutesAgo: 4,
      },
    )
    expect(text?.split("\n")[0]).toBe(
      "the word they practised most recently: know (a Shadowing card word; when they ask about the word they just practised, it is this one)",
    )
    expect(todayPart(text)).toEqual([
      "today: 2 lines (4 takes), the last take 4 minutes before this message",
      "best take of a line today with every word clear: 1 of 2",
      "words practised today from a Shadowing card (each one the reader picked to work on), latest first:",
      "- know: 3 lines, 6 takes, not clear in 0 of them",
      "- candidate: 1 lines, 3 takes, not clear in 2 of them",
      "lines read today, latest first:",
      "- “A candidate.”: 3 takes; not clear in the last take: candidate",
      "- “I'm curious.”: 1 takes; every word clear in the last take; got right by the last take: curious",
      "words not read well today, most often first:",
      "- candidate: 2 of 4 takes not read well — the syllable “dɪ” dropped: came out as “kæn·deɪt” for “kæn·dɪ·deɪt”; a later take of the same line got it right in 1 line(s)",
    ])
  })

  it("says when every word came out clear today, and when nothing was read today", () => {
    const empty = { lines: 0, takes: 0, lineDays: 0, clean: 0, words: [] }
    const clear = shadowingText(
      { lines: 5, takes: 9, lineDays: 6, clean: 2, words: [word] },
      {
        digest: { lines: 1, takes: 2, lineDays: 1, clean: 1, words: [] },
        lines: [{ sentence: "Go.", at: "2026-12-14T01:00:00.000Z", takes: 2, last: [], fixed: [] }],
        cards: [],
        minutesAgo: 90,
      },
    )
    expect(todayPart(clear)).toEqual([
      "today: 1 lines (2 takes), the last take 90 minutes before this message",
      "best take of a line today with every word clear: 1 of 1",
      "lines read today, latest first:",
      "- “Go.”: 2 takes; every word clear in the last take",
      "no word stood out as not read well today",
    ])
    const none = shadowingText(
      { lines: 5, takes: 9, lineDays: 6, clean: 2, words: [word] },
      { digest: empty, lines: [], cards: [], minutesAgo: null },
    )
    expect(todayPart(none)).toEqual(["today: nothing read aloud yet"])
    const lastNight = shadowingText(
      { lines: 5, takes: 9, lineDays: 6, clean: 2, words: [word] },
      { digest: empty, lines: [], cards: [], minutesAgo: 5 },
    )
    expect(todayPart(lastNight)).toEqual(["today: nothing read aloud yet; the last take 5 minutes before this message"])
  })

  it("holds back the words and lines an unanswered review card would give away, and says some were", () => {
    const text = shadowingText(
      { lines: 5, takes: 9, lineDays: 6, clean: 2, words: [word] },
      {
        digest: { lines: 2, takes: 3, lineDays: 2, clean: 1, words: [{ ...word, dark: 2 }] },
        lines: [
          { sentence: "A candidate.", at: "2026-12-14T01:00:00.000Z", takes: 2, last: ["candidate"], fixed: [] },
          { sentence: "Go.", at: "2026-12-14T00:58:00.000Z", takes: 1, last: [], fixed: [] },
        ],
        cards: [{ word: "candidate", lines: 1, takes: 2, dark: 2, at: "2026-12-14T01:00:00.000Z" }],
        minutesAgo: 2,
      },
      text => text.toLowerCase().includes("candidate"),
    )
    expect(text).toBe(
      [
        "the Shadowing card word practised most recently is held back until today's review cards are answered",
        "today: 2 lines (3 takes), the last take 2 minutes before this message",
        "best take of a line today with every word clear: 1 of 2",
        "lines read today, latest first:",
        "- “Go.”: 1 takes; every word clear in the last take",
        "no other word to show today",
        "Lines read aloud after the original in the last 14 days: 5 (9 takes)",
        "best take of a line each day with every word clear: 2 of 6",
        "no other word to show",
        "some words or lines held back until today's review cards are answered",
      ].join("\n"),
    )
  })

  it("names the latest card word only when nothing was read after it, and never one older than a held-back word", () => {
    const empty = { lines: 0, takes: 0, lineDays: 0, clean: 0, words: [] }
    const today = (lineAt: string) => ({
      digest: { lines: 2, takes: 3, lineDays: 2, clean: 2, words: [] },
      lines: [{ sentence: "Go.", at: lineAt, takes: 1, last: [], fixed: [] }],
      cards: [
        { word: "then", lines: 1, takes: 2, dark: 0, at: "2026-12-14T01:00:00.000Z" },
        { word: "know", lines: 1, takes: 1, dark: 0, at: "2026-12-14T00:50:00.000Z" },
      ],
      minutesAgo: 1,
    })
    const all = { ...empty, lines: 2, takes: 3, lineDays: 2, clean: 2 }
    expect(shadowingText(all, today("2026-12-14T01:05:00.000Z"))?.split("\n")[0]).toBe(
      "the Shadowing card word practised most recently: then (other lines were read aloud after it)",
    )
    expect(shadowingText(all, today("2026-12-14T01:00:00.000Z"), text => text === "then")?.split("\n")[0]).toBe(
      "the Shadowing card word practised most recently is held back until today's review cards are answered",
    )
  })

  it("is null when nothing was read aloud", () => {
    const empty = { lines: 0, takes: 0, lineDays: 0, clean: 0, words: [] }
    expect(shadowingText(empty, { digest: empty, lines: [], cards: [], minutesAgo: null })).toBeNull()
  })
})
