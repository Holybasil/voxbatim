#!/usr/bin/env node

/**
 * Move an episode's caption boundaries onto its measured word times.
 *
 * Usage:
 *   node scripts/retime.ts <slug> [--dry-run]
 *
 * **Rewrites timestamps in index.csv. Never the sentence text.** Units and index.zh.json are both
 * keyed by the English sentence, so neither is affected — the thing that would orphan a saved
 * expression is re-splitting, and this cannot re-split.
 *
 * It exists because `vtt-to-sentences.ts` places boundaries by interpolating character offsets
 * inside a whisper cue, and those drift from the audio — far enough that on the pilot episode 8% of
 * lines had words timed past their own end, which meant those words could never be highlighted at
 * all. This reads the switch point off the data instead of estimating it.
 *
 * index.words.json is rewritten in the same pass, because its offsets are relative to each
 * sentence's start and every start moves. The two files are only correct together.
 *
 * Always --dry-run first and read the moves. Recovery if a run is wrong: `git checkout` both files —
 * unlike align.ts this touches no audio, so there is nothing to pull back from R2.
 */
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs"
import { join } from "node:path"

import { TRANSCRIPT_FILE, appleOnOurClock, parseTtml } from "./lib/apple-transcript.ts"
import { readCsv, writeCsv } from "./lib/csv.ts"
import { largeMoveLine, largeMoves, retimeCaptions } from "./lib/retime-captions.ts"
import { timestampToSeconds } from "./lib/vtt-to-sentences.ts"
import { appleByRow, offsetsByRow, wordTimesFile } from "./lib/word-times.ts"

const OUT_ROOT = "public/podcast-folder"
/** The ceiling episode-data.test.ts enforces on the gap between two lines. Retiming leaves none. */
const MAX_GAP_SECONDS = 1.5

const log = (...a: unknown[]) => console.log(...a)
const die: (msg: string) => never = msg => {
  console.error(`✗ ${msg}`)
  process.exit(1)
}

function parseArgs(argv: string[]) {
  const opts: { slug: string | null; dryRun: boolean } = { slug: null, dryRun: false }
  for (const a of argv) {
    if (a === "--dry-run") opts.dryRun = true
    else if (!a.startsWith("--") && !opts.slug) opts.slug = a
    else die(`Unrecognized argument: ${a}`)
  }
  if (!opts.slug) die("Missing slug\nUsage: node scripts/retime.ts <slug> [--dry-run]")
  return opts as { slug: string; dryRun: boolean }
}

const opts = parseArgs(process.argv.slice(2))

const dir = join(OUT_ROOT, opts.slug)
const csvPath = join(dir, "index.csv")
const wordsPath = join(dir, "index.words.json")
const metaPath = join(dir, "index.json")

for (const p of [csvPath, metaPath]) if (!existsSync(p)) die(`Missing ${p}`)
if (!existsSync(wordsPath)) die(`Missing ${wordsPath}\n   Run: node scripts/words.ts ${opts.slug}`)

const sentences = readCsv(csvPath)
const meta = JSON.parse(readFileSync(metaPath, "utf-8"))
const wordsFile = JSON.parse(readFileSync(wordsPath, "utf-8"))
const perRow = offsetsByRow(sentences, wordsFile)

log(`▸ ${opts.slug}`)
log(`   ${sentences.length} lines, ${perRow.filter(Boolean).length} of them timed`)

/* ── Retime ── */

const result = retimeCaptions(sentences, perRow)

const lost = sentences.filter((s, i) => {
  const offsets = perRow[i]
  if (!offsets) return false
  return offsets.at(-1) > (timestampToSeconds(s.endTime) - timestampToSeconds(s.startTime)) * 1000
})
log(`   ${lost.length} line(s) currently have words past their own end — those words never light`)
const late = sentences.filter((_, i) => perRow[i]?.[0] < 0)
log(`   ${late.length} line(s) currently start after their first word — those lines light late`)
log(`   ${result.moves.length} line(s) move`)

if (result.moves.length) {
  const biggest = [...result.moves].sort((a, b) => Math.abs(b.deltaMs) - Math.abs(a.deltaMs))
  log("")
  log("   largest moves:")
  for (const m of biggest.slice(0, 10))
    log(
      `     line ${m.index + 1}  ${m.from} → ${m.to}  ${m.deltaMs > 0 ? "+" : ""}${m.deltaMs}ms  ${JSON.stringify(m.text.slice(0, 52))}`,
    )
  const median = biggest[Math.floor(biggest.length / 2)]
  log(`   median move ${Math.abs(median.deltaMs)}ms, largest ${Math.abs(biggest[0].deltaMs)}ms`)

  const applePath = join(dir, TRANSCRIPT_FILE)
  const apple = existsSync(applePath)
    ? appleOnOurClock(parseTtml(readFileSync(applePath, "utf-8")), meta, { rows: sentences, perRow }).words
    : null
  for (const m of largeMoves(biggest, apple)) log(largeMoveLine(m))
}

/* ── Check the invariants before writing anything ── */

for (const w of result.warnings) console.warn(`⚠  ${w}`)

const problems: string[] = []
for (const [i, s] of result.sentences.entries()) {
  const start = timestampToSeconds(s.startTime)
  const end = timestampToSeconds(s.endTime)
  if (end <= start) problems.push(`line ${i + 1} ends before it starts`)
  if (i + 1 < result.sentences.length) {
    const gap = timestampToSeconds(result.sentences[i + 1].startTime) - end
    if (gap < 0) problems.push(`line ${i + 1} overlaps line ${i + 2}`)
    if (gap > MAX_GAP_SECONDS) problems.push(`line ${i + 1}→${i + 2} leaves a ${gap.toFixed(2)}s gap`)
  }
}
const lastEnd = timestampToSeconds(result.sentences.at(-1)!.endTime)
if (lastEnd > meta.durationSeconds + 1)
  problems.push(`last line ends at ${lastEnd.toFixed(2)}s, past durationSeconds ${meta.durationSeconds}`)

for (const p of problems) console.error(`✗ ${p}`)
if (problems.length || result.warnings.length) die("refusing to write")

log("")
log(`   every timed word now lands inside its own line; no gaps, no overlaps`)
log(`   last line ends at ${lastEnd.toFixed(2)}s of ${meta.durationSeconds}s`)

if (opts.dryRun) {
  log("")
  log("→ dry run, nothing written")
  process.exit(0)
}

/* ── Write both files ── */

/*
 * The offsets are relative to the starts being written, so a run that updated one file and not the
 * other leaves every word misplaced by however far its line moved — median 200ms, up to 4.5s.
 *
 * **Both files are written to staging first and renamed afterwards, and that is as close to atomic
 * as two files get.** An earlier version wrote index.csv directly and renamed only the JSON, which
 * left exactly the window it claimed to be closing: a failed rename after a written CSV. It cannot
 * be made a single operation without a journal, and that is not worth it here — what matters is
 * that the gap is two adjacent renames in one directory rather than a full file write.
 */
const stagedWords = `${wordsPath}.tmp`
const stagedCsv = `${csvPath}.tmp`
writeFileSync(
  stagedWords,
  `${JSON.stringify(wordTimesFile(result.sentences, result.offsets, wordsFile, appleByRow(result.sentences, wordsFile)), null, 0)}\n`,
)
writeCsv(stagedCsv, result.sentences)
renameSync(stagedCsv, csvPath)
renameSync(stagedWords, wordsPath)

log("")
log(`✓ rewrote ${csvPath} and ${wordsPath}`)
