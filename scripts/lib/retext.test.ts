import assert from "node:assert/strict"
import { describe, it } from "node:test"

import { applyRetext, changedSpan, planRetext, planRetextBatch, verifyRetext } from "./retext.ts"
import { offsetsByRow } from "./word-times.ts"

const rows = [
  { startTime: "00:00:01.000", endTime: "00:00:03.000", text: "And ultimately, we're not just Mabel gazing." },
  { startTime: "00:00:03.000", endTime: "00:00:06.000", text: "So I think that third piece has to be solutions." },
  { startTime: "00:00:06.000", endTime: "00:00:07.000", text: "Yeah." },
]
const NAVEL = "And ultimately, we're not just navel gazing."

describe("planRetext", () => {
  it("plans a one-word correction and moves both keyed entries", () => {
    const plan = planRetext({ rows, from: rows[0].text, to: NAVEL, hasZh: true, hasWords: true })
    assert.equal(plan.ok, true)
    assert.equal(plan.lineIndex, 0)
    assert.equal(plan.wordCountChanged, false)
    assert.equal(plan.zh, "move")
    assert.equal(plan.words, "move")
  })

  it("drops the word times when the word count changes, and says so", () => {
    // Offsets are one integer per word, zipped positionally. A different count makes every offset
    // after the edit describe the wrong word, and nothing here can repair that.
    const plan = planRetext({
      rows,
      from: rows[0].text,
      to: "And ultimately, we are not just navel gazing.",
      hasZh: true,
      hasWords: true,
    })
    assert.equal(plan.ok, true)
    assert.equal(plan.wordCountChanged, true)
    assert.equal(plan.words, "drop")
    assert.equal(plan.zh, "move", "a translation survives a word-count change; only the offsets do not")
  })

  it("drops the translation only when asked to", () => {
    const plan = planRetext({
      rows,
      from: rows[0].text,
      to: NAVEL,
      hasZh: true,
      hasWords: true,
      dropZh: true,
    })
    assert.equal(plan.ok, true)
    assert.equal(plan.zh, "drop")
    assert.equal(plan.words, "move")
  })

  it("has nothing to drop when there is no translation", () => {
    const plan = planRetext({ rows, from: rows[0].text, to: NAVEL, dropZh: true })
    assert.equal(plan.zh, "absent")
  })

  it("reports absent entries rather than pretending they moved", () => {
    const plan = planRetext({ rows, from: rows[0].text, to: NAVEL })
    assert.equal(plan.zh, "absent")
    assert.equal(plan.words, "absent")
  })

  it("refuses what it cannot do safely", () => {
    const refuse = args => planRetext({ rows, ...args })
    assert.match(refuse({ from: "not a line", to: NAVEL }).problem!, /no line has that exact text/)
    assert.match(refuse({ from: rows[0].text, to: "" }).problem!, /no --to text/)
    assert.match(refuse({ from: "", to: NAVEL }).problem!, /no --from text/)
    assert.match(refuse({ from: rows[0].text, to: rows[0].text }).problem!, /identical/)
  })

  it("refuses a text that occurs on more than one line", () => {
    // One text cannot name which line was meant.
    const repeated = [...rows, { startTime: "00:00:07.000", endTime: "00:00:08.000", text: "Yeah." }]
    const plan = planRetext({ rows: repeated, from: "Yeah.", to: "Yeah?" })
    assert.equal(plan.ok, false)
    assert.match(plan.problem!, /2 lines have that exact text/)
  })

  it("takes a line number to say which of several identical lines is meant", () => {
    const repeated = [...rows, { startTime: "00:00:07.000", endTime: "00:00:08.000", text: "Yeah." }]
    const plan = planRetext({ rows: repeated, from: "Yeah.", to: "Yeah?", line: 4 })
    assert.equal(plan.ok, true)
    assert.equal(plan.lineIndex, 3)
  })

  it("refuses a line number that does not read the given text", () => {
    const repeated = [...rows, { startTime: "00:00:07.000", endTime: "00:00:08.000", text: "Yeah." }]
    const plan = planRetext({ rows: repeated, from: "Yeah.", to: "Yeah?", line: 2 })
    assert.equal(plan.ok, false)
    assert.match(plan.problem!, /line 2 does not read that text/)
  })

  it("refuses identical lines that carry per-occurrence word times", () => {
    const repeated = [...rows, { startTime: "00:00:07.000", endTime: "00:00:08.000", text: "Yeah." }]
    const plan = planRetext({ rows: repeated, from: "Yeah.", to: "Yeah?", line: 4, hasRepeats: true })
    assert.equal(plan.ok, false)
    assert.match(plan.problem!, /word times per occurrence/)
  })

  it("refuses a correction that would duplicate an existing line", () => {
    const plan = planRetext({ rows, from: rows[0].text, to: "Yeah." })
    assert.equal(plan.ok, false)
    assert.match(plan.problem!, /already reads exactly that/)
  })
})

describe("applyRetext + verifyRetext", () => {
  it("changes one text and no timestamp", () => {
    const after = applyRetext(rows, 0, NAVEL)
    assert.deepEqual(verifyRetext(rows, after, 0, NAVEL), [])
    assert.equal(after[0].text, NAVEL)
    assert.equal(after[0].startTime, rows[0].startTime)
    assert.equal(after[0].endTime, rows[0].endTime)
    assert.deepEqual(after.slice(1), rows.slice(1))
  })

  it("catches a timestamp that moved", () => {
    // The one thing this operation must never do, so it is checked against the input rather than
    // trusted to the code above.
    const after = applyRetext(rows, 0, NAVEL).map((r, i) => (i === 1 ? { ...r, startTime: "00:00:04.000" } : r))
    assert.match(verifyRetext(rows, after, 0, NAVEL).join(" "), /a timestamp moved/)
  })

  it("catches a second line changing", () => {
    const after = applyRetext(rows, 0, NAVEL).map((r, i) => (i === 2 ? { ...r, text: "Yep." } : r))
    assert.match(verifyRetext(rows, after, 0, NAVEL).join(" "), /was not the target/)
  })

  it("catches a row appearing or vanishing", () => {
    const after = applyRetext(rows, 0, NAVEL).slice(0, 2)
    assert.match(verifyRetext(rows, after, 0, NAVEL).join(" "), /row count changed/)
  })
})

describe("planRetextBatch", () => {
  const SOLUTIONS = "So I think that third piece has to be the solutions."
  const translations = { [rows[0].text]: "我们不只是自我陶醉。", [rows[1].text]: "所以我认为第三部分必须是解决方案。" }
  const words = { [rows[0].text]: [0, 1, 2, 3, 4, 5, 6], [rows[1].text]: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9] }
  const both = [
    { line: 1, from: rows[0].text, to: NAVEL },
    { line: 2, from: rows[1].text, to: SOLUTIONS, dropTranslation: true },
  ]

  it("leaves every occurrence of a repeated line its own word times", () => {
    const repeated = [...rows, { startTime: "00:00:07.000", endTime: "00:00:08.000", text: "Yeah." }]
    const file = { whisperModel: "large", words, repeats: { "Yeah.": [[0], [40]] } }
    const result = planRetextBatch({
      rows: repeated,
      entries: both.slice(0, 1),
      translations,
      words,
      units: [],
    })

    assert.deepEqual(result.rows[0].text, NAVEL)
    assert.deepEqual(offsetsByRow(result.rows, { ...file, words: result.words }), [
      [0, 1, 2, 3, 4, 5, 6],
      [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
      [0],
      [40],
    ])
  })

  it("carries a line's Apple mark with its word times, and drops it when they are dropped", () => {
    const apple = { [rows[0].text]: true, [rows[1].text]: true }
    const result = planRetextBatch({ rows, entries: both, translations, words, apple, units: [] })

    assert.equal(Object.hasOwn(result.words, NAVEL), true)
    assert.equal(Object.hasOwn(result.words, SOLUTIONS), false)
    assert.deepEqual(result.apple, { [NAVEL]: true })
  })

  it("rewrites identical lines one by one when each entry names its line", () => {
    const LOOP = "And I think we've got a big model coming up."
    const looped = [
      { startTime: "00:00:01.000", endTime: "00:00:02.000", text: LOOP },
      { startTime: "00:00:02.000", endTime: "00:00:03.000", text: LOOP },
      { startTime: "00:00:03.000", endTime: "00:00:04.000", text: LOOP },
    ]
    const result = planRetextBatch({
      rows: looped,
      entries: [
        { line: 2, from: LOOP, to: "We think this model will propel them.", dropTranslation: true },
        { line: 1, from: LOOP, to: "These five products matter.", dropTranslation: true },
        { line: 3, from: LOOP, to: "Do you know what I mean?", dropTranslation: true },
      ],
      translations: { [LOOP]: "我们有一个大模型马上要来。" },
      units: [],
    })
    assert.deepEqual(
      result.outcomes.map(o => o.status),
      ["applied", "applied", "applied"],
    )
    assert.deepEqual(
      result.rows.map(r => r.text),
      ["These five products matter.", "We think this model will propel them.", "Do you know what I mean?"],
    )
    assert.deepEqual(result.translations, {})
  })

  it("keeps the translation of the lines that still read the old text", () => {
    const YEAH = "Yeah."
    const result = planRetextBatch({
      rows: [
        { startTime: "00:00:01.000", endTime: "00:00:02.000", text: YEAH },
        { startTime: "00:00:02.000", endTime: "00:00:03.000", text: YEAH },
      ],
      entries: [{ line: 2, from: YEAH, to: "Yes, sir.", dropTranslation: false }],
      translations: { [YEAH]: "对。" },
      units: [],
    })
    assert.deepEqual(result.translations, { [YEAH]: "对。", "Yes, sir.": "对。" })
    const dropped = planRetextBatch({
      rows: result.rows.map(r => ({ ...r, text: YEAH })),
      entries: [{ line: 1, from: YEAH, to: "Yes, sir.", dropTranslation: true }],
      translations: { [YEAH]: "对。" },
      units: [],
    })
    assert.deepEqual(dropped.translations, { [YEAH]: "对。" })
  })

  it("applies every correction in order and rekeys what each line carries", () => {
    const result = planRetextBatch({ rows, entries: both, translations, words, units: [] })
    assert.deepEqual(
      result.outcomes.map(o => o.status),
      ["applied", "applied"],
    )
    assert.deepEqual(
      result.rows.map(r => r.text),
      [NAVEL, SOLUTIONS, "Yeah."],
    )
    assert.deepEqual(
      result.rows.map(r => [r.startTime, r.endTime]),
      rows.map(r => [r.startTime, r.endTime]),
    )
    assert.deepEqual(result.translations, { [NAVEL]: "我们不只是自我陶醉。" })
    assert.deepEqual(result.words, { [NAVEL]: [0, 1, 2, 3, 4, 5, 6] })
    assert.equal(result.outcomes[0].plan.zh, "move")
    assert.equal(result.outcomes[1].plan.zh, "drop")
    assert.equal(result.outcomes[1].plan.words, "drop")
    assert.equal(result.outcomes[1].translation, "所以我认为第三部分必须是解决方案。")
  })

  it("plans each entry against the rows the earlier entries produced", () => {
    const result = planRetextBatch({
      rows,
      entries: [
        { from: rows[0].text, to: NAVEL },
        { from: rows[0].text, to: "And ultimately, we're not just gazing." },
        { from: NAVEL, to: "And ultimately, we are not just navel gazing." },
      ],
      units: [],
    })
    assert.deepEqual(
      result.outcomes.map(o => o.status),
      ["applied", "refused", "applied"],
    )
    assert.match(result.outcomes[1].problem, /no line has that exact text/)
    assert.equal(result.rows[0].text, "And ultimately, we are not just navel gazing.")
  })

  it("skips a correction that would orphan a saved expression and still applies the rest", () => {
    const units = [{ sentenceText: rows[1].text, selectedText: "third piece" }]
    const result = planRetextBatch({ rows, entries: both, translations, words, units })
    assert.deepEqual(
      result.outcomes.map(o => o.status),
      ["applied", "orphan"],
    )
    assert.deepEqual(result.outcomes[1].orphaned, units)
    assert.equal(result.rows[1].text, rows[1].text)
    assert.equal(result.translations[rows[1].text], "所以我认为第三部分必须是解决方案。")
    assert.deepEqual(result.words[rows[1].text], words[rows[1].text])
  })

  it("does not blame a correction for a unit that was orphaned before it", () => {
    const units = [{ sentenceText: "A line no episode has any more.", selectedText: null }]
    const result = planRetextBatch({ rows, entries: both, translations, words, units })
    assert.deepEqual(
      result.outcomes.map(o => o.status),
      ["applied", "applied"],
    )
  })

  it("changes nothing it could not check, unless told nothing can have been saved", () => {
    const unchecked = planRetextBatch({ rows, entries: both, translations, words, units: null })
    assert.deepEqual(
      unchecked.outcomes.map(o => o.status),
      ["unchecked", "unchecked"],
    )
    assert.deepEqual(unchecked.rows, rows)
    assert.deepEqual(unchecked.translations, translations)

    const allowed = planRetextBatch({ rows, entries: both, translations, words, units: null, uncheckedOk: true })
    assert.deepEqual(
      allowed.outcomes.map(o => [o.status, o.unitsChecked]),
      [
        ["applied", false],
        ["applied", false],
      ],
    )
  })

  it("refuses an entry whose line number no longer matches its text", () => {
    const result = planRetextBatch({ rows, entries: [{ line: 2, from: rows[0].text, to: NAVEL }], units: [] })
    assert.equal(result.outcomes[0].status, "refused")
    assert.match(result.outcomes[0].problem, /expected line 2, found it on 1/)
    assert.deepEqual(result.rows, rows)
  })

  it("leaves its inputs untouched", () => {
    const snapshot = JSON.stringify({ rows, translations, words })
    planRetextBatch({ rows, entries: both, translations, words, units: [] })
    assert.equal(JSON.stringify({ rows, translations, words }), snapshot)
  })
})

describe("changedSpan", () => {
  it("isolates the changed words with a little context on each side", () => {
    assert.deepEqual(changedSpan(rows[0].text, NAVEL), {
      before: "we're not just",
      removed: "Mabel",
      added: "navel",
      after: "gazing.",
      truncatedBefore: true,
      truncatedAfter: false,
    })
  })

  it("shows an insertion or a deletion as an empty side", () => {
    assert.equal(changedSpan("has to be solutions.", "has to be the solutions.").removed, "∅")
    assert.equal(changedSpan("so so what", "so what").added, "∅")
  })
})
