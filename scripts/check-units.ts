#!/usr/bin/env node

/**
 * Do the saved expressions still point at anything?
 *
 * Read-only. SELECTs only, no writes of any kind. Besides `units` it checks the other rows tied to a
 * caption line — review answers on a saved or library sentence, cached analyses and follow-ups — and
 * skips a table that has not been created yet.
 *
 *   node --env-file=.env.local scripts/check-units.ts [slug…] [--json]
 *
 * **Why this exists.** A unit is anchored by its host sentence's exact text, so anything that moves a
 * caption boundary — `resplit.ts`, a re-ingest, a deleted episode — can leave one pointing at a line
 * that no longer exists. **An orphan is silent in all four directions**: the collection card renders
 * from the unit's own stored snapshot, its Listen link no-ops, the caption's bookmark reads *unsaved*
 * so a second press stores a duplicate, and nothing logs anything. `index.zh.json` and
 * `index.words.json` are keyed the same way and `episode-data.test.ts` guards both, because they
 * live in the repository; units live in Neon and structurally cannot be covered by a test here. That
 * left this check written down in CLAUDE.md as a manual `curl` and implemented nowhere.
 *
 * **Run it after every `resplit.ts --apply`, while the re-split is still undoable.**
 * `resplit.ts --check-units` answers the same question *before* the write, which is better; this is
 * what confirms the result and what you run when something has already happened.
 *
 * **It reports and never repairs.** A unit is the one thing in this project that cannot be
 * regenerated from the mp3, so an orphan's new home is offered as a candidate for a human to confirm,
 * never applied. `--json` prints the same findings machine-readably; a full copy of what readers made
 * comes from `export-db.ts --json`.
 *
 * Exit code is 1 when any anchor fails to resolve, so it can be chained after a re-split. A drifted
 * translation snapshot is reported and does **not** affect it — a card showing the translation as it
 * was at save time is the designed behaviour, not a fault.
 */
import { neon } from "@neondatabase/serverless"
import { existsSync, readFileSync } from "node:fs"
import { join } from "node:path"

import { TRANSLATION_FILE } from "../shared/language.ts"
import { type CsvRow, readCsv } from "./lib/csv.ts"
import { checkDatabaseUrl, describe } from "./lib/db-errors.ts"
import { readNotes } from "./lib/read-notes.ts"
import {
  ANCHORED_TABLES,
  type AnchorProblem,
  NOTE_PROBLEMS,
  UNDEFINED_TABLE,
  anchoredRowsQuery,
  checkAnchor,
  checkNote,
  toAnchorUnit,
  toAnchoredRow,
  unitsQuery,
} from "./lib/unit-anchors.ts"

const BASE = "public/podcast-folder"

type AnchorUnit = ReturnType<typeof toAnchorUnit>
type CheckedUnit = AnchorUnit & { problems: (AnchorProblem | { kind: "episode-missing" })[]; zhDrifted: boolean }

const args = process.argv.slice(2)
const AS_JSON = args.includes("--json")
const requested = args.filter(a => !a.startsWith("--"))

/** Everything human goes through here, so `--json` leaves stdout clean enough to pipe. */
const say = (...parts) => {
  if (!AS_JSON) console.log(...parts)
}

const fail: (message: string) => never = message => {
  console.error(message)
  process.exit(1)
}

/*
 * A typo'd slug would otherwise report "no saved expressions" and read as a clean result — the exact
 * silent pass this script exists to end.
 */
for (const slug of requested) {
  if (!existsSync(join(BASE, slug, "index.csv"))) fail(`no such episode: ${slug}`)
}

const url = process.env.DATABASE_URL
const urlProblem = checkDatabaseUrl(url, "scripts/check-units.ts")
if (urlProblem) fail(urlProblem)

const { text, params } = unitsQuery(requested, null)

const sql = neon(url!)

let rows
try {
  rows = await sql.query(text, params)
} catch (error) {
  fail(`failed: ${describe(error)}`)
}

const units = rows.map(toAnchorUnit)

const anchoredRows: ReturnType<typeof toAnchoredRow>[] = []
const skippedTables: string[] = []
for (const table of ANCHORED_TABLES) {
  const query = anchoredRowsQuery(table, requested)
  try {
    anchoredRows.push(...(await sql.query(query.text, query.params)).map(row => toAnchoredRow(table, row)))
  } catch (error) {
    if ((error as { code?: string } | null)?.code === UNDEFINED_TABLE) skippedTables.push(table)
    else fail(`failed: ${describe(error)}`)
  }
}

let notes
try {
  notes = await readNotes(sql, requested)
} catch (error) {
  fail(`failed: ${describe(error)}`)
}
if (notes === null) skippedTables.push("knowledge_notes")
notes ??= []

if (!units.length && !anchoredRows.length && !notes.length) {
  say(requested.length ? "no saved expressions in those episodes" : "no saved expressions yet")
  if (AS_JSON) console.log(JSON.stringify({ units: [], anchored: [], summary: { total: 0, skippedTables } }, null, 2))
  process.exit(0)
}

/** One pass per episode, so each `index.csv` is read once however many units point at it. */
const bySlug = new Map<string, AnchorUnit[]>()
for (const unit of units) {
  if (!bySlug.has(unit.slug)) bySlug.set(unit.slug, [])
  bySlug.get(unit.slug)!.push(unit)
}

const readJson = path => (existsSync(path) ? JSON.parse(readFileSync(path, "utf-8")) : null)

const checked: CheckedUnit[] = []

for (const [slug, slugUnits] of bySlug) {
  const csvPath = join(BASE, slug, "index.csv")

  /*
   * A deleted episode and a moved caption boundary are different facts with different remedies —
   * restore the episode, or re-anchor the unit — so they are never reported as the same thing.
   */
  if (!existsSync(csvPath)) {
    for (const unit of slugUnits) checked.push({ ...unit, problems: [{ kind: "episode-missing" }], zhDrifted: false })
    continue
  }

  const captions = readCsv(csvPath)
  /* `index.zh.json` is `{version, model, generatedAt, translations}` — the sentences are one level
   * down. Reading the envelope as the map makes every lookup undefined, which reports as "no drift"
   * rather than as an error: a check that silently checks nothing. */
  const translations = readJson(join(BASE, slug, TRANSLATION_FILE))?.translations ?? null

  for (const unit of slugUnits) {
    const problems = checkAnchor(unit, captions)
    const current = translations?.[unit.sentenceText]
    checked.push({
      ...unit,
      problems,
      zhDrifted: Boolean(unit.sentenceZh && current && current !== unit.sentenceZh),
    })
  }
}

const captionCache = new Map<string, CsvRow[] | null>()
const captionsOf = slug => {
  if (!captionCache.has(slug)) {
    const csvPath = join(BASE, slug, "index.csv")
    captionCache.set(slug, existsSync(csvPath) ? readCsv(csvPath) : null)
  }
  return captionCache.get(slug)!
}

const brokenAnchored = anchoredRows.flatMap(row => {
  const captions = captionsOf(row.slug)
  if (captions === null) return [{ ...row, problem: "episode-missing" }]
  return captions.some(caption => caption.text === row.sentenceText) ? [] : [{ ...row, problem: "orphaned" }]
})

const brokenNotes = notes.flatMap(note => {
  const captions = captionsOf(note.slug)
  if (captions === null) return [{ ...note, problem: "episode-missing" }]
  const problem = checkNote(note, captions)
  return problem ? [{ ...note, problem }] : []
})

const problemsOf = kind => checked.filter(unit => unit.problems.some(p => p.kind === kind))
const orphaned = problemsOf("orphaned")
const selectionLost = problemsOf("selection-not-in-sentence")
const episodeMissing = problemsOf("episode-missing")
const drifted = checked.filter(unit => unit.zhDrifted)

const quote = s => JSON.stringify(s)

for (const [slug, slugUnits] of bySlug) {
  const here = checked.filter(unit => unit.slug === slug)
  const broken = here.filter(unit => unit.problems.length)
  say(`\n▸ ${slug} — ${slugUnits.length} saved`)

  if (!broken.length) {
    say(`   ✓ every anchor resolves`)
  }

  for (const unit of broken) {
    for (const problem of unit.problems) {
      if (problem.kind === "episode-missing") {
        say(`   ✗ EPISODE GONE  ${quote(unit.sentenceText)}`)
        say(`        there is no ${join(BASE, slug, "index.csv")}`)
        continue
      }

      if (problem.kind === "selection-not-in-sentence") {
        say(`   ✗ SELECTION NOT IN ITS SENTENCE  ${quote(unit.selectedText)}`)
        say(`        stored host: ${quote(unit.sentenceText)}`)
        continue
      }

      say(`   ✗ ORPHANED  ${quote(unit.sentenceText)}`)
      if (unit.selectedText !== null) say(`        the saved expression is ${quote(unit.selectedText)}`)

      if (!problem.candidates.length) {
        say(`        its text is not in this episode's transcript at all — a re-ingest, not a re-split`)
        continue
      }
      if (problem.candidates.length > 1) {
        say(`        ${problem.candidates.length} possible homes — this line's text repeats, so a human has to pick`)
      }
      for (const candidate of problem.candidates) {
        say(`        now spans ${candidate.rows.length} line(s):`)
        for (const line of candidate.rows) say(`          ${quote(line)}`)
      }
    }
  }

  for (const unit of here.filter(unit => unit.zhDrifted)) {
    // Not a fault: the card is specified to show the snapshot taken at save time.
    say(`   · translation snapshot is older than ${TRANSLATION_FILE} — ${quote(unit.sentenceText)}`)
  }
}

if (brokenAnchored.length) {
  say(`\n▸ other rows tied to a caption line`)
  for (const row of brokenAnchored) {
    say(
      `   ✗ ${row.table}${row.id ? ` ${row.id}` : ""} — ${row.slug} — ${row.problem === "episode-missing" ? "EPISODE GONE" : "ORPHANED"}`,
    )
    say(`        ${quote(row.sentenceText)}`)
  }
}
if (brokenNotes.length) {
  say(`\n▸ notes (they still show the lines they saved; only their link and their place in the episode are lost)`)
  for (const note of brokenNotes) {
    say(
      `   ⚠ ${note.id} — ${note.slug} — ${note.problem === "episode-missing" ? "EPISODE GONE" : NOTE_PROBLEMS[note.problem]}`,
    )
    say(
      `        ${quote(note.texts[0])}${note.texts.length > 1 ? ` … ${quote(note.texts[note.texts.length - 1])}` : ""}`,
    )
  }
}
for (const table of skippedTables) say(`\n· ${table} does not exist yet, so it was not checked`)

const summary = {
  total: checked.length,
  episodes: bySlug.size,
  orphaned: orphaned.length,
  selectionLost: selectionLost.length,
  episodeMissing: episodeMissing.length,
  translationDrifted: drifted.length,
  anchoredChecked: anchoredRows.length,
  anchoredBroken: brokenAnchored.length,
  notesChecked: notes.length,
  notesLost: brokenNotes.length,
  skippedTables,
}

if (AS_JSON) {
  console.log(JSON.stringify({ units: checked, anchored: brokenAnchored, notes: brokenNotes, summary }, null, 2))
} else {
  say(`\n${summary.total} saved expression(s) across ${summary.episodes} episode(s)`)
  say(
    `   ${summary.orphaned} orphaned, ${summary.selectionLost} with a lost selection, ` +
      `${summary.episodeMissing} in a missing episode, ${summary.translationDrifted} on an older translation`,
  )
  say(
    `   ${summary.anchoredBroken} of ${summary.anchoredChecked} answer, analysis and follow-up row(s) lost their line`,
  )
  say(`   ${summary.notesLost} of ${summary.notesChecked} note(s) lost their lines (reported, never a failure)`)
  if (!summary.orphaned && !summary.selectionLost && !summary.episodeMissing && !summary.anchoredBroken) {
    say("\n✓ every anchor resolves")
  }
}

process.exitCode = orphaned.length || selectionLost.length || episodeMissing.length || brokenAnchored.length ? 1 : 0
