import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { describe, it } from "node:test"

import {
  SHADOW_CANDIDATES,
  SHADOW_LINES_MAX,
  digestShadow,
  pickLines,
  shadowCandidates,
  weekShadow,
} from "./shadow-digest.mjs"

const read = name => JSON.parse(readFileSync(new URL(`../../shared/${name}.json`, import.meta.url), "utf8"))
const cases = read("shadow-cases")

const phoneme = ([name, accuracy, spoken]) => ({ phoneme: name, accuracy, ...(spoken ? { spoken } : {}) })

const score = spec => {
  if (spec === null) return null
  if (spec === "Omission") return { accuracy: 0, error: "Omission", phonemes: [] }
  const phonemes = spec.map(phoneme)
  const accuracy = Math.round(phonemes.reduce((sum, p) => sum + p.accuracy, 0) / phonemes.length)
  return { accuracy, error: "None", phonemes }
}
const word = ([text, lit, learner, original, filler = false]) => ({
  text,
  filler,
  learner: score(learner),
  original: score(original),
  lit,
})
const rawWord = ([Word, ErrorType, phonemes, syllables]) => ({
  Word,
  ErrorType,
  Phonemes: phonemes.map(([Phoneme, AccuracyScore, spoken]) => ({
    Phoneme,
    AccuracyScore,
    NBestPhonemes: [
      { Phoneme: spoken, Score: 100 },
      { Phoneme: "zh", Score: 1 },
    ],
  })),
  Syllables: syllables.map(([Syllable, Grapheme, AccuracyScore]) => ({ Syllable, Grapheme, AccuracyScore })),
})
const row = entry => ({
  ...entry,
  words: entry.words.map(word),
  rawWords: entry.rawWords ? entry.rawWords.map(rawWord) : null,
})

describe("digestShadow (shared/shadow-cases.json)", () => {
  for (const entry of cases.digest) it(entry.name, () => assert.deepEqual(digestShadow(entry.rows.map(row)), entry.out))

  it("is empty for no takes", () => {
    assert.deepEqual(digestShadow([]), { lines: 0, takes: 0, lineDays: 0, clean: 0, words: [] })
  })

  it("carries no score", () => {
    const digest = digestShadow(cases.digest[0].rows.map(row))
    assert.doesNotMatch(JSON.stringify(digest), /score|accuracy/)
  })

  it("takes the best take of a line each day: the same line on two days is two line-days", () => {
    const [first, second, third] = cases.digest[0].rows.map(row)
    const digest = digestShadow([
      first,
      { ...second, day: "2026-12-06", at: "2026-12-06T02:00:00.000Z" },
      { ...third, day: "2026-12-06", at: "2026-12-06T02:01:00.000Z" },
    ])
    assert.equal(digest.lines, 1)
    assert.equal(digest.takes, 3)
    assert.equal(digest.lineDays, 2)
    assert.equal(digest.clean, 1)
    assert.deepEqual(
      digest.words.map(entry => [entry.word, entry.takes, entry.dark, entry.fixed, entry.still]),
      [["candidate", 3, 2, 1, 0]],
    )
  })
})

const weekRows = () => {
  const [first, second, third, manager] = cases.digest[0].rows.map(row)
  return [
    { ...first, day: "2026-11-30", at: "2026-11-30T02:00:00.000Z" },
    { ...second, day: "2026-12-01", at: "2026-12-01T02:00:00.000Z" },
    { ...first, day: "2026-12-08", at: "2026-12-08T02:00:00.000Z" },
    { ...third, day: "2026-12-09", at: "2026-12-09T02:00:00.000Z" },
    { ...third, day: "2026-12-10", at: "2026-12-10T02:00:00.000Z" },
    { ...manager, day: "2026-12-10", at: "2026-12-10T03:00:00.000Z" },
  ]
}

describe("weekShadow", () => {
  const week = { start: "2026-12-07", end: "2026-12-13" }

  it("digests the week itself and counts the words to watch in the four weeks before", () => {
    const result = weekShadow({ rows: weekRows(), week, named: ["candidate", "curious"] })
    assert.equal(result.now.lines, 2)
    assert.deepEqual(
      result.now.words.map(entry => [entry.word, entry.takes, entry.dark]),
      [
        ["candidate", 3, 1],
        ["manager", 1, 1],
        ["the", 1, 1],
      ],
    )
    assert.deepEqual(result.before, [
      {
        word: "candidate",
        named: true,
        now: { takes: 3, dark: 1 },
        weeks: [{ start: "2026-11-30", takes: 2, dark: 2 }],
      },
      { word: "curious", named: true, now: null, weeks: [] },
    ])
  })

  it("leaves out a word that was neither named nor read aloud before", () => {
    const result = weekShadow({ rows: weekRows(), week, named: [] })
    assert.deepEqual(
      result.before.map(entry => entry.word),
      ["candidate"],
    )
    assert.equal(result.before[0].named, false)
  })

  it("reads no further back than four weeks", () => {
    const [old] = weekRows()
    const result = weekShadow({
      rows: [{ ...old, day: "2026-11-08", at: "2026-11-08T02:00:00.000Z" }, ...weekRows().slice(2)],
      week,
      named: [],
    })
    assert.deepEqual(result.before, [])
  })
})

const library = [
  { slug: "ep-a", text: "A strong candidate would win.", seconds: 2.4 },
  { slug: "ep-a", text: "Every candidate we met had shipped something real last year.", seconds: 4.1 },
  { slug: "ep-a", text: "The candidate pool, the candidate pipeline, all of it changed.", seconds: 3.9 },
  { slug: "ep-b", text: "So we asked each candidate to walk us through one decision.", seconds: 3.5 },
  { slug: "ep-b", text: "Candidate.", seconds: 0.6 },
  { slug: "ep-e", text: "The candidate is in there.", seconds: 0.4 },
  { slug: "ep-e", text: "Ask the candidate about it.", seconds: 1.2 },
  {
    slug: "ep-c",
    text: "And the candidate who got the job was the one who kept asking why until the room went quiet, honestly.",
    seconds: 12.5,
  },
  { slug: "ep-c", text: "Two candidates dropped out before the final round.", seconds: 3.0 },
  { slug: "ep-d", text: "I told the candidate we would call back on Monday.", seconds: 3.2 },
]
const translationOf = (slug, text) => (text.startsWith("So we asked") ? "所以我们请每位候选人讲一个决定。" : null)

describe("pickLines", () => {
  const rows = cases.digest[0].rows.map(row)

  it("takes the line the word was last read badly in, then lines never read aloud, short ones and other episodes first", () => {
    const picked = pickLines({ word: "candidate", rows, library, shadowed: new Set(), translationOf })
    assert.deepEqual(picked, [
      { slug: "ep-a", sentence: "A strong candidate would win.", zh: null },
      { slug: "ep-d", sentence: "I told the candidate we would call back on Monday.", zh: null },
      {
        slug: "ep-b",
        sentence: "So we asked each candidate to walk us through one decision.",
        zh: "所以我们请每位候选人讲一个决定。",
      },
    ])
    assert.equal(picked.length, SHADOW_LINES_MAX)
  })

  it("matches the whole word only, and passes over a line too short to practise on", () => {
    const picked = pickLines({ word: "candidate", rows: [], library, shadowed: new Set(), translationOf })
    const sentences = picked.map(line => line.sentence)
    assert.ok(!sentences.includes("Two candidates dropped out before the final round."))
    assert.ok(!sentences.includes("Candidate."))
  })

  it("passes over a line whose timing was squeezed: under a second and a half, or faster than anyone speaks", () => {
    const squeezed = library.filter(line => line.slug === "ep-e")
    assert.deepEqual(
      pickLines({ word: "candidate", rows: [], library: squeezed, shadowed: new Set(), translationOf }),
      [],
    )
    const fast = [{ slug: "ep-f", text: "So the candidate we met last week had shipped it all alone.", seconds: 1.6 }]
    assert.deepEqual(pickLines({ word: "candidate", rows: [], library: fast, shadowed: new Set(), translationOf }), [])
  })

  it("never offers a line already read aloud as a new one", () => {
    const shadowed = new Set(["ep-d\u0000I told the candidate we would call back on Monday."])
    const picked = pickLines({ word: "candidate", rows: [], library, shadowed, translationOf })
    assert.ok(!picked.some(line => line.slug === "ep-d"))
  })

  it("puts a line over ten seconds after every shorter one", () => {
    const few = library.filter(line => line.slug === "ep-c" || line.slug === "ep-d")
    const picked = pickLines({ word: "candidate", rows: [], library: few, shadowed: new Set(), translationOf })
    assert.deepEqual(
      picked.map(line => line.slug),
      ["ep-d", "ep-c"],
    )
  })

  it("gives fewer than three when the library has no more, and none when the word is nowhere", () => {
    const one = library.slice(0, 1)
    assert.equal(pickLines({ word: "candidate", rows, library: one, shadowed: new Set(), translationOf }).length, 1)
    assert.deepEqual(pickLines({ word: "zebra", rows, library, shadowed: new Set(), translationOf }), [])
  })

  it("drops the line it was read badly in once that line is gone from the library", () => {
    const without = library.slice(1)
    const picked = pickLines({ word: "candidate", rows, library: without, shadowed: new Set(), translationOf })
    assert.ok(!picked.some(line => line.sentence === "A strong candidate would win."))
    assert.equal(picked.length, SHADOW_LINES_MAX)
  })
})

describe("shadowCandidates", () => {
  const rows = cases.digest[0].rows.map(row)

  it("offers the words read badly most often that have a line to practise on, with their lines", () => {
    const digest = digestShadow(rows)
    const candidates = shadowCandidates({ digest, rows, library, shadowed: new Set(), translationOf })
    assert.deepEqual(
      candidates.map(entry => [entry.word, entry.kind, entry.sound, entry.lines.length]),
      [["candidate", "sound", "i", 3]],
    )
    assert.ok(candidates.length <= SHADOW_CANDIDATES)
  })
})
