import assert from "node:assert/strict"
import { describe, it } from "node:test"

import { captionRecords, startSeconds } from "./caption-records.mjs"

const rows = [
  { startTime: "00:00:00.000", endTime: "00:00:01.000", text: "Yeah." },
  { startTime: "00:01:05.900", endTime: "00:01:07.000", text: "Humans are bad at coding." },
  { startTime: "01:02:03.400", endTime: "01:02:04.000", text: "Yeah." },
]

const translations = { "Yeah.": "是的。", "Humans are bad at coding.": "人类不擅长写代码 & more?" }

const parse = url => {
  const u = new URL(url, "http://x")
  const [, slug, line] = u.pathname.split("/")
  return { slug, line, params: Object.fromEntries(u.searchParams) }
}

describe("startSeconds", () => {
  it("floors the start timestamp to whole seconds", () => {
    assert.equal(startSeconds("00:00:00.000"), 0)
    assert.equal(startSeconds("00:01:05.900"), 65)
    assert.equal(startSeconds("01:02:03.400"), 3723)
  })
})

describe("captionRecords", () => {
  const records = captionRecords("ep-a", rows, translations)

  it("makes one record per row, the English text as the only content", () => {
    assert.equal(records.length, rows.length)
    assert.deepEqual(
      records.map(r => r.content),
      rows.map(r => r.text),
    )
  })

  it("puts nothing in meta, since Pagefind searches meta", () => {
    for (const r of records) assert.equal(r.meta, undefined)
  })

  it("filters by episode and sorts by a zero-padded line number", () => {
    assert.deepEqual(
      records.map(r => r.filters),
      rows.map(() => ({ episode: ["ep-a"] })),
    )
    assert.deepEqual(
      records.map(r => r.sort.line),
      ["00000", "00001", "00002"],
    )
  })

  it("carries slug, line, occurrence, start second and translation in the url", () => {
    assert.deepEqual(parse(records[1].url), {
      slug: "ep-a",
      line: "1",
      params: { n: "0", t: "65", zh: "人类不擅长写代码 & more?" },
    })
  })

  it("counts repeats of the same sentence from 0", () => {
    assert.equal(parse(records[0].url).params.n, "0")
    assert.equal(parse(records[2].url).params.n, "1")
  })

  it("leaves zh out when the line has no translation", () => {
    const [record] = captionRecords("ep-b", [rows[1]], {})
    assert.equal("zh" in parse(record.url).params, false)
  })
})
