import assert from "node:assert/strict"
import { readFileSync, readdirSync } from "node:fs"
import { join } from "node:path"
import { describe, it } from "node:test"

import { queryParamFindings } from "./query-params.ts"

const ROOT = join(import.meta.dirname, "..", "..")

const sources = () =>
  ["src", "scripts", "shared"].flatMap(dir =>
    (readdirSync(join(ROOT, dir), { recursive: true }) as string[])
      .filter(path => /\.(ts|tsx)$/.test(path) && !/\.test\./.test(path))
      .map(path => join(dir, path)),
  )

describe("queryParamFindings", () => {
  it("flags a constant query given more parameters than its placeholders", () => {
    const source = `const CARDS = \`select * from review_cards where user_id = $1\`
      sql.query(CARDS, [userId, true])`
    assert.deepEqual(queryParamFindings(source).mismatches, [{ line: 2, placeholders: 1, params: 2, exact: true }])
  })

  it("flags a query given fewer parameters than its placeholders", () => {
    const source = `sql.query("select 1 from units where user_id = $1 and slug = $2", [userId])`
    assert.equal(queryParamFindings(source).mismatches.length, 1)
  })

  it("accepts a query whose placeholders and parameters match", () => {
    const source = `const WHERE = "user_id = $1"
      sql.query(\`select 1 from units where \${WHERE} and slug = $2\`, [userId, slug])`
    assert.deepEqual(queryParamFindings(source), { checked: 1, skipped: [], mismatches: [] })
  })

  it("treats placeholders built at run time as a floor", () => {
    const source = `const params = range ? [userId, zone, range.start, range.end] : [userId, zone]
      sql.query(\`select 1 from units where user_id = $1 and $2::text is not null \${within(range)}\`, params)
      sql.query(\`select 1 from units where user_id = $1 and slug = $3 \${within(range)}\`, [userId])`
    const findings = queryParamFindings(source)
    assert.equal(findings.checked, 2)
    assert.deepEqual(findings.mismatches, [{ line: 3, placeholders: 3, params: 1, exact: false }])
  })

  it("skips a call whose parameters cannot be counted", () => {
    const source = `sql.query(text, [userId, ...rest])`
    assert.deepEqual(queryParamFindings(source).skipped, [1])
  })
})

describe("every query in the repository", () => {
  it("is given as many parameters as its highest placeholder", () => {
    const mismatches = sources().flatMap(path =>
      queryParamFindings(readFileSync(join(ROOT, path), "utf8"), path).mismatches.map(found => ({ path, ...found })),
    )
    assert.deepEqual(mismatches, [])
  })
})
