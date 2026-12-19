#!/usr/bin/env node

/**
 * Re-split an already-ingested episode's captions under the current splitting rule.
 *
 * Text is never changed — only where the lines break. So translations and word timings keyed by
 * sentence survive for every sentence the rule leaves alone. A joined line's word timings are its
 * pieces' timings joined, so only `translate.ts` is needed afterwards.
 *
 *   node --env-file=.env.local scripts/resplit.ts <slug…> [--apply] [--check-units]
 *
 * **`--check-units` answers "what would this write break" before it writes anything**, which is the
 * one thing `check-units.ts` cannot do afterwards: once the file is rewritten, an orphan's original
 * line is gone. This script is the only place that holds the old lines and the new ones at once.
 * It is opt-in and **never fatal** — the content pipeline has to run with no database reachable, so
 * an unreachable Neon costs you the extra answer and nothing else.
 *
 * **It reads `index.csv`, never `index.source.vtt`, and that is the whole reason it exists.**
 * Re-deriving from the VTT is what `ingest.ts` does, and it does not reproduce a shipped episode:
 * the VTT is on the untrimmed timeline, and `align.ts`'s edge trim folded real speech into an
 * `adCuts` range, where re-deriving treats it as cut. Measured on 2026-08-04:
 * 6 words vanish on `friendship-breakups`, 24 on `on-point-on-brand` including its closing line.
 * `align.ts` *shifts* existing sentences rather than re-deriving them, which is why the shipped
 * files still hold that speech and the VTT round trip cannot.
 *
 * The invariant that makes this safe: re-splitting is a **re-partition**, so joining the new lines
 * with single spaces must reproduce joining the old ones, byte for byte. Nothing is written unless it
 * holds — a re-split that changes a character has stopped being a re-split.
 */
import { neon } from "@neondatabase/serverless"
import { readFileSync, renameSync, writeFileSync } from "node:fs"
import { existsSync } from "node:fs"
import { join } from "node:path"

import { type CsvRow, readCsv, writeCsv } from "./lib/csv.ts"
import { checkDatabaseUrl, describe } from "./lib/db-errors.ts"
import { warnNotesLost } from "./lib/read-notes.ts"
import { planResplit } from "./lib/resplit.ts"
import { type CandidateHost, checkAnchor, toAnchorUnit, unitsQuery } from "./lib/unit-anchors.ts"
import { timestampToSeconds } from "./lib/vtt-to-sentences.ts"
import { appleByRow, offsetsByRow, wordTimesFile } from "./lib/word-times.ts"

const BASE = "public/podcast-folder"

type OrphanedUnit = ReturnType<typeof toAnchorUnit> & { candidates: CandidateHost[] }

const args = process.argv.slice(2)
const APPLY = args.includes("--apply")
const CHECK_UNITS = args.includes("--check-units")
const slugs = args.filter(a => !a.startsWith("--"))

if (!slugs.length) {
  console.error("usage: node scripts/resplit.ts <slug…> [--apply] [--check-units]")
  process.exit(1)
}

/**
 * Which saved expressions this write would leave pointing at nothing.
 *
 * **Warns, never blocks.** A re-split that orphans a unit can still be the right thing to do — you
 * re-save the expression afterwards. What must not happen is doing it without knowing, so the finding
 * is repeated at the end of the run where it cannot scroll past. Anything that stops the check
 * itself — no `DATABASE_URL`, an unreachable endpoint — is reported and stepped over.
 */
const findUnitsOrphanedBy = async (slug: string, rows: CsvRow[]): Promise<OrphanedUnit[]> => {
  const url = process.env.DATABASE_URL
  const urlProblem = checkDatabaseUrl(url, "scripts/resplit.ts --check-units")
  if (urlProblem) {
    console.log(`   ! saved expressions not checked — ${urlProblem}`)
    return []
  }

  let units
  try {
    const { text, params } = unitsQuery([slug], null)
    units = (await neon(url!).query(text, params)).map(toAnchorUnit)
  } catch (error) {
    console.log(`   ! saved expressions not checked — ${describe(error)}`)
    return []
  }

  const orphaned: OrphanedUnit[] = []
  for (const unit of units) {
    const problem = checkAnchor(unit, rows).find(p => p.kind === "orphaned")
    if (problem) orphaned.push({ ...unit, candidates: problem.candidates })
  }

  if (!orphaned.length) {
    console.log(`   ✓ ${units.length} saved expression(s) here, none orphaned by this write`)
    return []
  }

  console.log(`\n   ⚠ this write would orphan ${orphaned.length} of ${units.length} saved expression(s):`)
  for (const unit of orphaned) {
    console.log(`      host  ${JSON.stringify(unit.sentenceText)}`)
    if (unit.selectedText !== null) console.log(`      saved ${JSON.stringify(unit.selectedText)}`)
    for (const candidate of unit.candidates) {
      console.log(`      becomes ${candidate.rows.length} line(s):`)
      for (const line of candidate.rows) console.log(`        ${JSON.stringify(line)}`)
    }
  }
  return orphaned
}

let failed = false
let anyChange = false
const orphanedByThisRun: (OrphanedUnit & { slug: string })[] = []
const notesLostByThisRun: { id: string; texts: string[]; slug: string }[] = []

for (const slug of slugs) {
  const file = join(BASE, slug, "index.csv")
  if (!existsSync(file)) {
    console.error(`✗ ${slug}: no ${file}`)
    failed = true
    continue
  }

  const rows = readCsv(file)
  const wordsFile = join(BASE, slug, "index.words.json")
  const wordsDoc = existsSync(wordsFile) ? JSON.parse(readFileSync(wordsFile, "utf8")) : null
  const { next, changes, kept, offsets, apple } = planResplit(
    rows,
    offsetsByRow(rows, wordsDoc),
    appleByRow(rows, wordsDoc),
  )

  console.log(`\n▸ ${slug}`)
  console.log(`   ${rows.length} → ${next.length} lines, ${changes.length} sentence(s) joined`)
  for (const change of changes) {
    console.log(`\n   ── ${change.after.startTime}`)
    for (const line of change.before) console.log(`   −  ${JSON.stringify(line.text)}`)
    console.log(`   +  ${JSON.stringify(change.after.text)}`)
  }
  for (const group of kept)
    console.log(
      `\n   ! ${group[0].startTime} left split: joined it would pass the forced-break limit (${group.length} lines)`,
    )
  if (wordsDoc) {
    const carried = changes.filter(c => offsets[next.indexOf(c.after)]).length
    console.log(`\n   word timings carried onto ${carried} of ${changes.length} joined line(s)`)
  }

  /*
   * Byte for byte, not word for word. Normalising whitespace here would let a lost or doubled space
   * through, and a space is exactly what `useCaptionSelection` needs to match when it checks that a
   * saved expression is a substring of its line.
   */
  const before = rows.map(r => r.text).join(" ")
  const after = next.map(r => r.text).join(" ")
  if (before !== after) {
    const at = [...before].findIndex((ch, i) => ch !== after[i])
    console.error(`\n   ✗ REFUSED: not a re-partition — first difference at character ${at}`)
    console.error(`      was: ${JSON.stringify(before.slice(Math.max(0, at - 40), at + 40))}`)
    console.error(`      now: ${JSON.stringify(after.slice(Math.max(0, at - 40), at + 40))}`)
    failed = true
    continue
  }
  console.log(`\n   ✓ text identical, byte for byte (${before.length} characters)`)

  for (let i = 0; i < next.length; i++) {
    if (timestampToSeconds(next[i].endTime) < timestampToSeconds(next[i].startTime))
      throw new Error(`row ${i + 2} ends before it starts`)
    if (i && timestampToSeconds(next[i].startTime) < timestampToSeconds(next[i - 1].startTime))
      throw new Error(`row ${i + 2} starts before the row above it`)
  }
  console.log("   ✓ timestamps ordered")

  if (!changes.length) continue
  anyChange = true

  /* Before the write, because afterwards the orphan's original line no longer exists anywhere. */
  if (CHECK_UNITS) orphanedByThisRun.push(...(await findUnitsOrphanedBy(slug, next)).map(unit => ({ ...unit, slug })))
  if (CHECK_UNITS && !checkDatabaseUrl(process.env.DATABASE_URL, "scripts/resplit.ts --check-units"))
    notesLostByThisRun.push(
      ...(await warnNotesLost(process.env.DATABASE_URL, slug, rows, next)).map(note => ({ ...note, slug })),
    )

  if (APPLY) {
    const staged = [[`${file}.tmp`, file]]
    writeCsv(`${file}.tmp`, next)
    if (wordsDoc) {
      writeFileSync(`${wordsFile}.tmp`, `${JSON.stringify(wordTimesFile(next, offsets, wordsDoc, apple), null, 0)}\n`)
      staged.push([`${wordsFile}.tmp`, wordsFile])
    }
    for (const [from, to] of staged) renameSync(from, to)
    console.log(`   → wrote ${staged.map(([, to]) => to).join(", ")}`)
    console.log(`   next: node scripts/translate.ts ${slug}`)
  }
}

if (!APPLY && anyChange) console.log("\ndry run — nothing written. Re-run with --apply")

if (anyChange && !CHECK_UNITS) {
  console.log("\nSaved expressions were not checked. Re-run with --check-units to see what this would orphan,")
  console.log("  or afterwards: node --env-file=.env.local scripts/check-units.ts <slug…>")
}

/* Repeated here because the per-episode report is buried under the diff of every line that moved. */
if (notesLostByThisRun.length) {
  console.log(
    `\n⚠ ${notesLostByThisRun.length} note(s) ${APPLY ? "lost" : "would lose"} their lines (they keep showing them):`,
  )
  for (const note of notesLostByThisRun) console.log(`   ${note.slug}  ${JSON.stringify(note.texts[0])}`)
}

if (orphanedByThisRun.length) {
  console.log(`\n⚠ ${orphanedByThisRun.length} saved expression(s) ${APPLY ? "were" : "would be"} orphaned:`)
  for (const unit of orphanedByThisRun) {
    console.log(`   ${unit.slug}  ${JSON.stringify(unit.selectedText ?? unit.sentenceText)}`)
  }
  console.log("An orphan is silent in every direction — re-save these by hand. See CLAUDE.md.")
}

if (anyChange && APPLY) {
  console.log("\nAfter translate.ts, confirm the anchors:")
  console.log(`  node --env-file=.env.local scripts/check-units.ts ${slugs.join(" ")}`)
}

process.exit(failed ? 1 : 0)
