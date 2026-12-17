import assert from "node:assert/strict"
import { describe, it } from "node:test"

import { reportStatements, rewriteStatements } from "./rewrite.mjs"

const plan = {
  userId: "u1",
  model: "opus",
  overviewId: "ov-1",
  overview: {
    version: 2,
    summary: null,
    review: {},
    practise: [],
    week: { start: "2026-11-30", end: "2026-12-06" },
  },
  lessons: [{ id: "l1", profileId: "p1", body: { questions: [] } }],
  profileWrites: [
    {
      id: "p1",
      kind: "expression",
      existing: true,
      lemmaKey: "pick up",
      senseNo: 1,
      problem: "misread",
      weakness: "literal",
      confusedWith: null,
      noteZh: "n",
      spoken: true,
      evidence: [],
    },
    {
      id: "p2",
      kind: "expression",
      existing: false,
      lemmaKey: "gone",
      senseNo: 0,
      problem: "missed",
      weakness: "not_remembered",
      confusedWith: null,
      noteZh: "新的",
      spoken: false,
      evidence: [{ id: "r:1", day: "2026-12-01" }],
    },
    {
      id: "s1",
      kind: "pronunciation",
      existing: false,
      noteZh: "n",
      members: [{ word: "curious", sound: "ri" }],
      evidence: [],
    },
  ],
  days: [{ day: "2026-12-10", body: { version: 3 } }],
}

describe("rewriteStatements", () => {
  const statements = rewriteStatements(plan, 1)
  const texts = statements.map(statement => statement.text.replace(/\s+/g, " "))

  it("updates the week's overview and each day by id, leaving period, week and seen_at alone", () => {
    const overview = texts.find(text => text.includes("'mentor_overview'") || text.includes("where id = $3"))
    assert.match(
      overview,
      /^update mentor_notes set body = \$1::jsonb, prompt_version = \$2, updated_at = now\(\) where id = \$3 and user_id = \$4 and kind = 'mentor_overview'/,
    )
    assert.doesNotMatch(overview, /seen_at|period =/)
    const day = texts.find(text => text.includes("'day_summary'"))
    assert.match(
      day,
      /^update mentor_notes set body = \$1::jsonb, prompt_version = \$2, updated_at = now\(\) where user_id = \$3 and kind = 'day_summary' and period = \$4/,
    )
    assert.ok(!texts.some(text => /insert into mentor_notes/.test(text)))
  })

  it("only gives an existing expression its weakness, never its note or evidence", () => {
    const existing = statements.find(statement => statement.params.includes("p1"))
    assert.match(
      existing.text.replace(/\s+/g, " "),
      /^update learner_profile set problem = coalesce\(problem, \$1\), weakness = \$2, confused_with = \$3/,
    )
    assert.doesNotMatch(existing.text, /note_zh|evidence/)
    const added = statements.find(statement => statement.params.includes("p2"))
    assert.match(added.text, /insert into learner_profile/)
  })

  it("writes the new list's lessons, keeping one already answered", () => {
    const lesson = texts.find(text => text.includes("mentor_lessons"))
    assert.match(
      lesson,
      /where not exists \(select 1 from mentor_practice_attempts where lesson_id = mentor_lessons.id\)/,
    )
  })

  it("never writes a profile build, so the nightly run reads the same facts", () => {
    assert.ok(
      !statements.some(statement =>
        statement.params.some(param => typeof param === "string" && param.includes("through")),
      ),
    )
    assert.ok(!texts.some(text => /profile_build/.test(text)))
  })
})

describe("reportStatements", () => {
  const versions = { weekVersion: 3, dayVersion: 3 }
  const report = {
    mode: "dry-run",
    userId: "u1",
    week: { ...plan, problems: [] },
    days: plan.days.map(day => ({ ...day, write: true, failed: false })),
  }

  it("writes the reviewed week and days exactly as the report holds them", () => {
    const statements = reportStatements(report, "u1", versions)
    assert.deepEqual(statements, [
      ...rewriteStatements(report.week, 3),
      ...rewriteStatements({ userId: "u1", profileWrites: [], overview: null, lessons: [], days: report.days }, 3),
    ])
  })

  it("refuses an applied report, another account, an error or a failed day", () => {
    assert.throws(() => reportStatements({ ...report, mode: "apply" }, "u1", versions), /--dry-run/)
    assert.throws(() => reportStatements(report, "u2", versions), /another account/)
    assert.throws(
      () => reportStatements({ ...report, week: { ...report.week, userId: "u2" } }, "u1", versions),
      /week is for another account/,
    )
    assert.equal(reportStatements({ ...report, week: null }, "u1", versions).length, report.days.length)
    assert.throws(() => reportStatements({ ...report, error: "x" }, "u1", versions), /error/)
    assert.throws(
      () => reportStatements({ ...report, days: [{ day: "2026-12-10", write: false, failed: true }] }, "u1", versions),
      /failed/,
    )
  })
})
