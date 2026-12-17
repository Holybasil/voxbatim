#!/usr/bin/env node

/**
 * Usage:
 *   node scripts/apple-words.mjs <slug> [--dry-run] [--json] [--skip <line,…>]
 *
 * --skip leaves those lines (1-based, as numbered in index.csv) as they are.
 */
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs"
import { join } from "node:path"

import { TRANSCRIPT_FILE, deliveryProblem, parseTtml, servedWords } from "./lib/apple-transcript.mjs"
import { appleFill, writesAnything } from "./lib/apple-words.mjs"
import { readCsv } from "./lib/csv.mjs"
import { appleByRow, offsetsByRow, wordTimesFile } from "./lib/word-times.mjs"

const OUT_ROOT = "public/podcast-folder"
const FLAGS = ["--dry-run", "--json", "--skip"]
const USAGE = "Usage: node scripts/apple-words.mjs <slug> [--dry-run] [--json] [--skip <line,…>]"

const args = process.argv.slice(2)
const slug = args.find((a, i) => !a.startsWith("--") && args[i - 1] !== "--skip")
const skipList = args.includes("--skip") ? (args[args.indexOf("--skip") + 1] ?? "") : null
const skipped = new Set((skipList ?? "").split(",").filter(Boolean).map(Number))
const dryRun = args.includes("--dry-run")
const asJson = args.includes("--json")
const unknown = args.filter(a => a.startsWith("--") && !FLAGS.includes(a))
const badSkip = skipList !== null && (!skipped.size || [...skipped].some(n => !Number.isInteger(n) || n < 1))
if (!slug || unknown.length || badSkip) {
  console.error(USAGE)
  process.exit(1)
}

const dir = join(OUT_ROOT, slug)
const wordsPath = join(dir, "index.words.json")
const readJson = p => JSON.parse(readFileSync(p, "utf-8"))
const NOTHING = { added: 0, reopened: 0, partial: 0, stillTogether: 0, closed: 0, split: 0 }
const finish = (counts, problem) => {
  if (asJson) console.log(JSON.stringify({ slug, ...counts, problem }))
  process.exit(0)
}
const skip = (reason, problem) => {
  console.log(`→ ${reason}; ${wordsPath} not written`)
  finish(NOTHING, problem)
}

for (const file of ["index.csv", "index.json"])
  if (!existsSync(join(dir, file))) {
    console.error(`✗ Missing ${join(dir, file)}`)
    process.exit(1)
  }
if (!existsSync(wordsPath)) skip("no index.words.json, so whisper timed nothing to add to", "no index.words.json")
if (!existsSync(join(dir, TRANSCRIPT_FILE))) skip(`no ${TRANSCRIPT_FILE}`, `no ${TRANSCRIPT_FILE}`)

const meta = readJson(join(dir, "index.json"))
const apple = parseTtml(readFileSync(join(dir, TRANSCRIPT_FILE), "utf-8"))
const rows = readCsv(join(dir, "index.csv"))
const file = readJson(wordsPath)
const problem = deliveryProblem(apple, meta, { rows, perRow: offsetsByRow(rows, file) })
if (problem) skip(problem, problem)

const result = appleFill({ rows, file, served: servedWords(apple, meta.adCuts ?? []) })

console.log(`▸ ${slug}`)
if (!result.ok) {
  for (const w of result.warnings) console.warn(`⚠  ${w}`)
  skip("Apple's words do not line up with these captions", "Apple's words do not line up with these captions")
}

if (skipped.size) {
  const whisper = offsetsByRow(rows, file)
  const marked = appleByRow(rows, file)
  const kept = i => !skipped.has(i + 1)
  for (const n of skipped) {
    if (n > rows.length) continue
    result.perRow[n - 1] = whisper[n - 1]
    result.fromApple[n - 1] = marked[n - 1]
  }
  result.filled = result.filled.filter(kept)
  result.reopened = result.reopened.filter(r => kept(r.index))
  result.closed = result.closed.filter(c => kept(c.index))
  result.split = result.split.filter(s => kept(s.index))
  console.log(`   skipping line(s) ${[...skipped].join(", ")} as asked`)
}

const untimed = result.perRow.filter(o => !o).length
const seconds = ms => `${(ms / 1000).toFixed(2)}s`
const counts = {
  added: result.filled.length,
  reopened: result.reopened.length,
  partial: result.reopened.filter(r => r.partial).length,
  stillTogether: result.reopened.filter(r => r.stillTogether).length,
  closed: result.closed.length,
  split: result.split.length,
}
console.log(`   ${counts.added} line(s) whisper left untimed now timed from Apple; ${untimed} still untimed`)
for (const i of result.filled) console.log(`     ${rows[i].startTime}  ${JSON.stringify(rows[i].text.slice(0, 72))}`)
console.log(
  `   ${counts.reopened} line(s) whose first word whisper left with no length now open where Apple heard them; ` +
    `${counts.partial} held back by the line before's last word, ${counts.stillTogether} of those still light their first two words together`,
)
for (const r of result.reopened)
  console.log(
    `     L${r.index + 1} ${rows[r.index].startTime}  ${seconds(r.leadMs)} earlier · later words ${seconds(r.laterShiftMs)}` +
      `${r.partial ? " · held back" : ""}${r.stillTogether ? " · still together" : ""}  ${JSON.stringify(rows[r.index].text.slice(0, 60))}`,
  )

console.log(`   ${counts.closed} line(s) whose last words whisper put on one time now end where Apple heard them`)
for (const c of result.closed) {
  const words = rows[c.index].text.split(/\s+/).filter(Boolean)
  console.log(
    `     L${c.index + 1} ${rows[c.index].startTime}  last word ${seconds(c.lastShiftMs)} later · ` +
      `${JSON.stringify(words.slice(-c.words).join(" "))}  ${JSON.stringify(result.perRow[c.index].slice(-c.words))}`,
  )
}

console.log(
  `   ${counts.split} line(s) whose middle words whisper put on one time now follow Apple there (` +
    `${result.split.reduce((sum, s) => sum + s.runs, 0)} run(s))`,
)
for (const s of result.split)
  console.log(
    `     L${s.index + 1} ${rows[s.index].startTime}  ${s.words} word(s) over ${seconds(s.spreadMs)}  ${JSON.stringify(rows[s.index].text.slice(0, 60))}`,
  )

if (!writesAnything(counts)) skip("nothing to add, reopen, close or split", null)
if (dryRun) {
  console.log(`→ dry run; ${wordsPath} not written`)
  finish(counts, null)
}

const staging = `${wordsPath}.tmp`
writeFileSync(staging, `${JSON.stringify(wordTimesFile(rows, result.perRow, file, result.fromApple), null, 0)}\n`)
renameSync(staging, wordsPath)
console.log(`✓ wrote ${wordsPath}`)
console.log(`   Next: node scripts/retime.mjs ${slug} --dry-run`)
finish(counts, null)
