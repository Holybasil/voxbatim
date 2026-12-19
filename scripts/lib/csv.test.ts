/**
 * What this file locks down.
 *
 * `index.csv` is the only representation of the captions, and both halves of this module are the
 * only things that read and write it. Most of it cannot be wrong in an interesting way. Four things
 * can:
 *
 * 1. **Round trip.** `writeCsv` then `readCsv` must be identity. Everything downstream — the episode
 *    page, `align.ts`, `retrim.ts`, `translate.ts` — assumes it without checking.
 *
 * 2. **The quoting branches.** The text cell is quoted with inner quotes doubled, and the reader has
 *    to undo exactly that. None of the shipped CSVs contains a `""` at all, so nothing in the
 *    library exercises it — which is why it is pinned here rather than trusted.
 *
 * 3. **The `quoted` guard, which is where the two copies of this parser disagreed.**
 *    `scripts/align.ts` carried a private `readCsv` that tested only `startsWith('"')`, so a cell
 *    that opens with a quote and does not close with one had its **last character silently eaten**
 *    by `slice(1, -1)`. This one requires both ends and a length of 2, and returns anything else
 *    verbatim. Deleting the private copy is only safe while that behaviour is asserted, so the
 *    assertion has to outlive the deletion.
 *
 * 4. **No trailing newline.** `Papa.parse(header: true)` turns one into a row with `startTime: ''`,
 *    and `transToSeconds(undefined)` then throws on the episode page. The two hand-made CSVs have
 *    none either, so this is the shipped shape and not a preference.
 */
import assert from "node:assert/strict"
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { after, describe, it } from "node:test"

import { CSV_HEADER, readCsv, writeCsv } from "./csv.ts"

const dir = mkdtempSync(join(tmpdir(), "voxbatim-csv-"))
let n = 0
/** A fresh path per case, so a failure never reads another case's file. */
const tmp = () => join(dir, `case-${n++}.csv`)

/** Write `rows` through writeCsv and read them straight back. */
const roundTrip = rows => {
  const path = tmp()
  writeCsv(path, rows)
  return readCsv(path)
}

after(() => rmSync(dir, { recursive: true, force: true }))

describe("writeCsv", () => {
  it("writes the fixed header", () => {
    const path = tmp()
    writeCsv(path, [{ startTime: "00:00:00.000", endTime: "00:00:01.000", text: "Hello." }])
    assert.equal(readFileSync(path, "utf-8").split("\n")[0], CSV_HEADER)
  })

  it("leaves no trailing newline", () => {
    const path = tmp()
    writeCsv(path, [{ startTime: "00:00:00.000", endTime: "00:00:01.000", text: "Hello." }])
    const raw = readFileSync(path, "utf-8")
    assert.equal(raw.endsWith("\n"), false)
    assert.equal(raw.split("\n").length, 2) // header + one row, nothing else
  })

  it("writes a header and nothing else for an empty episode", () => {
    const path = tmp()
    writeCsv(path, [])
    assert.equal(readFileSync(path, "utf-8"), CSV_HEADER)
  })

  it("doubles inner quotes", () => {
    const path = tmp()
    writeCsv(path, [{ startTime: "00:00:00.000", endTime: "00:00:01.000", text: 'He said "no".' }])
    assert.equal(readFileSync(path, "utf-8").split("\n")[1], '00:00:00.000;00:00:01.000;"He said ""no""."')
  })
})

describe("readCsv", () => {
  it("round-trips plain rows", () => {
    const rows = [
      { startTime: "00:00:00.000", endTime: "00:00:02.500", text: "95% of engineers use Codex." },
      { startTime: "00:00:02.500", endTime: "00:00:04.000", text: "Yeah." },
    ]
    assert.deepEqual(roundTrip(rows), rows)
  })

  it("round-trips MM:SS.mmm, which nothing ships any more but both parsers still accept", () => {
    const rows = [{ startTime: "01:02.000", endTime: "01:04.500", text: "Older format." }]
    assert.deepEqual(roundTrip(rows), rows)
  })

  it("round-trips text containing quotes", () => {
    const rows = [{ startTime: "00:00:00.000", endTime: "00:00:01.000", text: 'He said "no", twice: "no".' }]
    assert.deepEqual(roundTrip(rows), rows)
  })

  it("round-trips a text cell that is nothing but quotes", () => {
    const rows = [{ startTime: "00:00:00.000", endTime: "00:00:01.000", text: '""' }]
    assert.deepEqual(roundTrip(rows), rows)
  })

  it("keeps semicolons in the text, because only the first two are separators", () => {
    const rows = [{ startTime: "00:00:00.000", endTime: "00:00:01.000", text: "One; two; three." }]
    assert.deepEqual(roundTrip(rows), rows)
  })

  it("round-trips an empty text cell", () => {
    const rows = [{ startTime: "00:00:00.000", endTime: "00:00:01.000", text: "" }]
    assert.deepEqual(roundTrip(rows), rows)
  })

  it("returns an empty list for a header-only file", () => {
    const path = tmp()
    writeCsv(path, [])
    assert.deepEqual(readCsv(path), [])
  })

  it("rejects an unexpected header, naming the file", () => {
    const path = tmp()
    writeFileSync(path, 'Start;End;Text\n00:00:00.000;00:00:01.000;"Hi."')
    assert.throws(
      () => readCsv(path),
      (e: Error) => e.message.includes(path) && /unexpected header/i.test(e.message),
    )
  })

  it("rejects a row with fewer than two separators instead of returning nonsense", () => {
    const path = tmp()
    writeFileSync(path, `${CSV_HEADER}\n00:00:00.000;00:00:01.000;"Fine."\ngarbage`)
    assert.throws(() => readCsv(path), /malformed row/i)
  })

  it("rejects a row with exactly one separator", () => {
    const path = tmp()
    writeFileSync(path, `${CSV_HEADER}\n00:00:00.000;00:00:01.000`)
    assert.throws(() => readCsv(path), /malformed row/i)
  })
})

/*
 * The divergence that justified deleting scripts/align.ts' private copy. Each of these cells opens
 * with a quote and does not close with one; the private copy ran slice(1, -1) on all of them and
 * dropped the final character. Nothing produces such a cell today — writeCsv always emits both ends
 * — which is exactly why the reader has to be pinned rather than trusted to keep behaving.
 */
describe("readCsv: a cell that opens with a quote but does not close with one", () => {
  const unbalanced = ['"unterminated', '"', '"a', 'no quotes at all"']

  for (const cell of unbalanced) {
    it(`returns ${JSON.stringify(cell)} verbatim rather than truncating it`, () => {
      const path = tmp()
      writeFileSync(path, `${CSV_HEADER}\n00:00:00.000;00:00:01.000;${cell}`)
      assert.deepEqual(readCsv(path), [{ startTime: "00:00:00.000", endTime: "00:00:01.000", text: cell }])
    })
  }
})
