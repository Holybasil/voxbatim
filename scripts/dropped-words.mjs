#!/usr/bin/env node

/**
 * Usage:
 *   node scripts/dropped-words.mjs <slug> [--batch <entries.json>] [--json]
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"

import { TRANSCRIPT_FILE, deliveryProblem, parseTtml, servedWords } from "./lib/apple-transcript.mjs"
import { readCsv } from "./lib/csv.mjs"
import { droppedWordsBatch, findDroppedWords } from "./lib/dropped-words.mjs"
import { detectSilence } from "./lib/silence.mjs"
import { secondsToTimestamp } from "./lib/vtt-to-sentences.mjs"
import { offsetsByRow } from "./lib/word-times.mjs"

const OUT_ROOT = "public/podcast-folder"

const args = process.argv.slice(2)
const slug = args.find((a, i) => !a.startsWith("--") && args[i - 1] !== "--batch")
const batchPath = args.includes("--batch") ? args[args.indexOf("--batch") + 1] : null
const asJson = args.includes("--json")
if (!slug || (args.includes("--batch") && !batchPath)) {
  console.error("Usage: node scripts/dropped-words.mjs <slug> [--batch <entries.json>] [--json]")
  process.exit(1)
}

const dir = join(OUT_ROOT, slug)
const readJson = p => JSON.parse(readFileSync(p, "utf-8"))

function check() {
  for (const file of ["index.csv", "index.json", "index.words.json", TRANSCRIPT_FILE, "index.mp3"])
    if (!existsSync(join(dir, file))) return { problem: `no ${file}`, found: [] }
  const meta = readJson(join(dir, "index.json"))
  const apple = parseTtml(readFileSync(join(dir, TRANSCRIPT_FILE), "utf-8"))
  const rows = readCsv(join(dir, "index.csv"))
  const timed = offsetsByRow(rows, readJson(join(dir, "index.words.json")))
  const problem = deliveryProblem(apple, meta, { rows, perRow: timed })
  if (problem) return { problem: `${problem}, so nothing was added`, found: [] }
  const found = findDroppedWords({
    rows,
    timed,
    served: servedWords(apple, meta.adCuts ?? []),
    silence: detectSilence(join(dir, "index.mp3"), { duration: meta.durationSeconds }),
  })
  return { problem: null, found, rows }
}

const { problem, found, rows } = check()
const batch = rows ? droppedWordsBatch(rows, found) : []
if (batchPath) writeFileSync(batchPath, `${JSON.stringify(batch, null, 2)}\n`)

const items = found.map(f => ({
  line: f.lineIndex + 1,
  after: f.wordIndex < 0 ? f.lineIndex : f.lineIndex + 1,
  start: secondsToTimestamp(f.from),
  heard: f.heard,
  spare: Number(f.spare.toFixed(2)),
  voiced: Number(f.voiced.toFixed(2)),
}))

if (asJson) {
  console.log(JSON.stringify({ slug, problem, found: items, lines: batch.length }))
  process.exit(0)
}
if (problem) {
  console.log(`${slug}: ${problem}`)
  process.exit(0)
}
console.log(
  `${slug}: ${items.length} place(s) where the audio is voiced, the captions have nothing, and Apple heard words`,
)
for (const i of items)
  console.log(`  L${i.line} ${i.start}  +“${i.heard}”  spare ${i.spare}s, voiced ${Math.round(i.voiced * 100)}%`)
for (const e of batch) console.log(`\n  L${e.line}  ${e.from}\n     → ${e.to}`)
if (batchPath) console.log(`\n${batch.length} line(s) written to ${batchPath}; apply with scripts/retext.mjs --batch`)
