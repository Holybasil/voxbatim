import assert from "node:assert/strict"
import { dirname, join } from "node:path"
import { describe, it } from "node:test"
import { fileURLToPath } from "node:url"

import { findUnfiltered, scanTree } from "./lib/tombstone-sql.mjs"

const root = join(dirname(fileURLToPath(import.meta.url)), "..")
const lines = source => findUnfiltered(source, "x.ts").map(({ line }) => line)

describe("findUnfiltered", () => {
  it("passes a read that excludes tombstones", () => {
    assert.deepEqual(lines("q(`select id from units where user_id = $1 and deleted_at is null`)"), [])
  })

  it("flags a read without the filter, at the line of its from", () => {
    assert.deepEqual(lines("q(`select id\n  from knowledge_notes\n  where user_id = $1`)"), [2])
  })

  it("flags a subquery left unfiltered under a filtered outer query", () => {
    const source = `q(\`select id from units u where u.deleted_at is null
      and exists (select 1 from units o where o.lemma_key = u.lemma_key)\`)`
    assert.deepEqual(lines(source), [2])
  })

  it("flags one of two sibling subqueries that share an alias when only the other is filtered", () => {
    const source = `q(\`select
      (select u.a from units u where u.id = r.id and u.deleted_at is null) as a,
      (select u.b from units u where u.id = r.id) as b
    from review_cards r\`)`
    assert.deepEqual(lines(source), [3])
  })

  it("flags an unaliased subquery when only the unaliased outer query is filtered", () => {
    const source = "q(`select id from units where deleted_at is null and lemma_key in (select lemma_key from units)`)"
    assert.deepEqual(lines(source), [1])
  })

  it("matches the filter in any case", () => {
    assert.deepEqual(lines("q(`SELECT id FROM units AS u WHERE u.DELETED_AT IS NULL`)"), [])
  })

  it("keeps a filter written inside its own parentheses at the query's level", () => {
    assert.deepEqual(lines("q(`select id from units u where (u.deleted_at is null and u.kind = 'x')`)"), [])
  })

  it("ignores writes", () => {
    assert.deepEqual(lines("q(`delete from units where id = $1`); q(`update units set x = 1`)"), [])
    assert.deepEqual(lines("q(`insert into units (id) values ($1)`)"), [])
  })

  it("ignores prose that only mentions a table", () => {
    assert.deepEqual(lines(`throw new Error("could not read from units")`), [])
  })
})

describe("scanTree", () => {
  it("finds no read of units or knowledge_notes without deleted_at is null in src/ or scripts/", () => {
    const found = scanTree(root, ["src", "scripts"])
    assert.deepEqual(
      found.map(({ file, line, table }) => `${file}:${line} ${table}`),
      [],
      "each from/join of units or knowledge_notes needs its own deleted_at is null at the same level",
    )
  })
})
