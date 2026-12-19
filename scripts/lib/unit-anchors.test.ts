import assert from "node:assert/strict"
import { describe, it } from "node:test"

import * as schema from "./schema.ts"
import {
  ANCHORED_TABLES,
  EXPORTED_TABLES,
  UNIT_ANCHOR_COLUMNS,
  anchoredRowsQuery,
  checkAnchor,
  checkNote,
  exportRowsQuery,
  findCandidateHosts,
  notesLostBy,
  notesQuery,
  toAnchorNote,
  toAnchorUnit,
  toAnchoredRow,
  unitsQuery,
} from "./unit-anchors.ts"

const rows = texts => texts.map(text => ({ text }))

/** The shape a re-split produces: one sentence, before and after the rule moved its boundary. */
const BEFORE = ["I like the way she puts it, because it is honest.", "And that is rare."]
const AFTER = ["I like the way she puts it,", "because it is honest.", "And that is rare."]

const unit = (over = {}) => ({ sentenceText: BEFORE[0], selectedText: null, ...over })

describe("unitsQuery", () => {
  /*
   * A tombstone keeps its dedupe key so a re-save revives the row. Reading them back would report
   * deleted expressions as orphans forever.
   */
  it("always excludes tombstones", () => {
    assert.match(unitsQuery([], null).text, /deleted_at is null/)
    assert.match(unitsQuery(["a-slug"], ["acc"]).text, /deleted_at is null/)
  })

  it("reads every episode of every account only when told to, and takes no parameters then", () => {
    const { text, params } = unitsQuery([], null)
    assert.deepEqual(params, [])
    assert.ok(!text.includes("$1"))
    assert.ok(!text.includes("user_id ="))
  })

  it("refuses to guess whose units to read", () => {
    assert.throws(() => unitsQuery([], undefined as never), /name the accounts/)
  })

  it("passes slugs as a parameter rather than interpolating them", () => {
    const { text, params } = unitsQuery(["a-slug", "b-slug"], null)
    assert.deepEqual(params, [["a-slug", "b-slug"]])
    assert.match(text, /slug = any\(\$1\)/)
    assert.ok(!text.includes("a-slug"))
  })

  it("filters by account in SQL, after the slugs when both are given", () => {
    assert.deepEqual(unitsQuery([], ["acc"]).params, [["acc"]])
    assert.match(unitsQuery([], ["acc"]).text, /user_id = any\(\$1\)/)
    const both = unitsQuery(["a-slug"], ["acc"])
    assert.deepEqual(both.params, [["a-slug"], ["acc"]])
    assert.match(both.text, /slug = any\(\$1\) and user_id = any\(\$2\)/)
  })

  it("selects the declared columns", () => {
    assert.ok(unitsQuery([], null).text.includes(UNIT_ANCHOR_COLUMNS))
    assert.ok(!UNIT_ANCHOR_COLUMNS.includes("*"))
  })
})

describe("toAnchorUnit", () => {
  it("maps a row, keeping NULL distinct from an empty string", () => {
    assert.deepEqual(
      toAnchorUnit({
        id: "u1",
        kind: "sentence",
        slug: "an-episode",
        selected_text: null,
        sentence_text: "A line.",
        sentence_zh: null,
      }),
      { id: "u1", kind: "sentence", slug: "an-episode", selectedText: null, sentenceText: "A line.", sentenceZh: null },
    )
  })

  it("keeps a selection unit's selection", () => {
    const unit = toAnchorUnit({
      id: "u2",
      kind: "selection",
      slug: "an-episode",
      selected_text: "a line",
      sentence_text: "A line.",
      sentence_zh: "一行。",
    })
    assert.equal(unit.selectedText, "a line")
    assert.equal(unit.sentenceZh, "一行。")
  })

  it("treats a missing column as null rather than the string 'undefined'", () => {
    const unit = toAnchorUnit({ id: 1, kind: "sentence", slug: "s", sentence_text: "A line." })
    assert.equal(unit.selectedText, null)
    assert.equal(unit.sentenceZh, null)
    assert.equal(unit.id, "1")
  })
})

describe("findCandidateHosts", () => {
  it("finds the rows a split sentence now spans", () => {
    const found = findCandidateHosts(BEFORE[0], rows(AFTER))
    assert.equal(found.length, 1)
    assert.deepEqual(found[0].rows, ["I like the way she puts it,", "because it is honest."])
  })

  it("finds the single row a merged sentence now sits inside", () => {
    const found = findCandidateHosts("because it is honest.", rows(BEFORE))
    assert.equal(found.length, 1)
    assert.deepEqual(found[0].rows, [BEFORE[0]])
  })

  it("returns every occurrence, because a repeated line has no unambiguous home", () => {
    const found = findCandidateHosts("Yeah.", rows(["Yeah.", "So anyway.", "Yeah."]))
    assert.equal(found.length, 2)
    assert.deepEqual(
      found.map(f => f.rows),
      [["Yeah."], ["Yeah."]],
    )
  })

  it("returns nothing when the text is gone from the transcript entirely", () => {
    assert.deepEqual(findCandidateHosts("never said this", rows(AFTER)), [])
  })

  it("returns nothing for an empty episode", () => {
    assert.deepEqual(findCandidateHosts(BEFORE[0], []), [])
  })
})

describe("checkAnchor", () => {
  it("clears a unit whose host row is still there verbatim", () => {
    assert.deepEqual(checkAnchor(unit(), rows(BEFORE)), [])
  })

  it("clears a selection unit whose selection is inside its host", () => {
    assert.deepEqual(checkAnchor(unit({ selectedText: "puts it" }), rows(BEFORE)), [])
  })

  it("reports an orphan with the rows its text became", () => {
    const problems = checkAnchor(unit(), rows(AFTER))
    assert.equal(problems.length, 1)
    assert.equal(problems[0].kind, "orphaned")
    assert.deepEqual(problems[0].candidates[0].rows, ["I like the way she puts it,", "because it is honest."])
  })

  it("reports an orphan even when no candidate can be found", () => {
    const problems = checkAnchor(unit(), rows(["Something else entirely."]))
    assert.deepEqual(problems, [{ kind: "orphaned", candidates: [] }])
  })

  /*
   * The whole point of the exact-equality host test. A substring test would clear this unit, and the
   * app would still be unable to find its row — which is the silent state this script exists to end.
   */
  it("does not accept a row that merely contains the host sentence", () => {
    const problems = checkAnchor(unit({ sentenceText: "because it is honest." }), rows(BEFORE))
    assert.equal(problems[0].kind, "orphaned")
  })

  it("reports a stored selection that is not inside its stored sentence", () => {
    assert.deepEqual(checkAnchor(unit({ selectedText: "not in here" }), rows(BEFORE)), [
      { kind: "selection-not-in-sentence" },
    ])
  })

  it("reports both facts separately when both are wrong", () => {
    const problems = checkAnchor(unit({ selectedText: "not in here" }), rows(AFTER))
    assert.deepEqual(
      problems.map(p => p.kind),
      ["orphaned", "selection-not-in-sentence"],
    )
  })
})

describe("anchoredRowsQuery", () => {
  it("reads only the review answers that point at a caption line", () => {
    const { text, params } = anchoredRowsQuery("review_attempts")
    assert.match(text, /source in \('own', 'library'\)/)
    assert.match(text, /sentence_text <> ''/)
    assert.deepEqual(params, [])
  })

  it("narrows every table to the episodes asked for through a parameter", () => {
    for (const table of ANCHORED_TABLES) {
      const { text, params } = anchoredRowsQuery(table, ["a"])
      assert.match(text, /slug = any\(\$1\)/)
      assert.deepEqual(params, [["a"]])
    }
  })

  it("groups follow-up messages so one line is reported once", () => {
    assert.match(anchoredRowsQuery("mentor_messages").text, /group by slug, sentence_text/)
  })

  it("refuses a table it does not know", () => {
    assert.throws(() => anchoredRowsQuery("units"))
  })
})

describe("toAnchoredRow", () => {
  it("keeps the table and the line, with no id where the table has none", () => {
    assert.deepEqual(toAnchoredRow("sentence_analyses", { id: null, slug: "ep", sentence_text: "Hi." }), {
      table: "sentence_analyses",
      id: null,
      slug: "ep",
      sentenceText: "Hi.",
    })
  })
})

describe("exportRowsQuery", () => {
  it("leaves tombstoned units and notes out", () => {
    assert.match(exportRowsQuery("units").text, /^select \* from units where deleted_at is null$/)
    assert.match(exportRowsQuery("knowledge_notes").text, /^select \* from knowledge_notes where deleted_at is null$/)
  })

  it("reads every other table whole", () => {
    for (const table of EXPORTED_TABLES.filter(t => t !== "units" && t !== "knowledge_notes")) {
      assert.deepEqual(exportRowsQuery(table), { text: `select * from ${table}`, params: [] })
    }
  })

  it("names only tables the schema declares", () => {
    const declared = Object.entries(schema)
      .filter(([name]) => name.endsWith("_TABLE"))
      .map(([, value]): unknown => value)
    for (const table of EXPORTED_TABLES) assert.ok(declared.includes(table), table)
  })

  it("refuses a table it does not know", () => {
    assert.throws(() => exportRowsQuery("episode_progress"))
  })
})

describe("notesQuery", () => {
  it("reads live notes only, scoped to the episodes asked for", () => {
    assert.match(notesQuery().text, /from knowledge_notes where deleted_at is null order by/)
    assert.deepEqual(notesQuery(["ep"]).params, [["ep"]])
    assert.match(notesQuery(["ep"]).text, /deleted_at is null and slug = any\(\$1\)/)
  })
})

describe("checkNote", () => {
  const rows = ["A.", "B.", "C.", "D."].map(text => ({ text }))
  const note = texts => ({ texts, firstOccurrence: 0 })

  it("finds nothing wrong with a note still in place", () => {
    assert.equal(checkNote(note(["B.", "C."]), rows), null)
  })

  it("says which end is gone", () => {
    assert.equal(checkNote(note(["X.", "C."]), rows), "first-gone")
    assert.equal(checkNote(note(["B.", "X."]), rows), "last-gone")
  })

  it("says when both ends are there but apart or out of order", () => {
    assert.equal(checkNote(note(["C.", "B."]), rows), "apart")
  })

  it("maps a row the way the export reads it", () => {
    assert.deepEqual(toAnchorNote({ id: 1, slug: "ep", first_occurrence: 2, lines: [{ text: "A.", zh: "甲" }] }), {
      id: "1",
      slug: "ep",
      firstOccurrence: 2,
      texts: ["A."],
    })
  })
})

describe("notesLostBy", () => {
  it("names only the notes a change breaks", () => {
    const before = ["A.", "B.", "C."].map(text => ({ text }))
    const after = ["A.", "B changed.", "C."].map(text => ({ text }))
    const kept = { id: "kept", texts: ["A."], firstOccurrence: 0 }
    const lost = { id: "lost", texts: ["B."], firstOccurrence: 0 }
    const alreadyGone = { id: "gone", texts: ["Z."], firstOccurrence: 0 }
    assert.deepEqual(
      notesLostBy([kept, lost, alreadyGone], before, after).map(note => note.id),
      ["lost"],
    )
  })
})
