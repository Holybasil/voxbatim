/**
 * Correct a mis-transcribed word in one caption line, and repair what was keyed to it.
 *
 *   node --env-file=.env.local scripts/retext.ts <slug> [--line <n>] --from "<line, verbatim>" --to "<corrected>" [--drop-translation] [--apply]
 *   node --env-file=.env.local scripts/retext.ts <slug> --batch <entries.json> [--apply] [--unchecked-ok]
 *
 * **Dry run by default.** Nothing is written without `--apply`.
 *
 * This is the counterpart of `retime.ts`: that one rewrites timestamps and never text, this one
 * rewrites text and never timestamps. It exists because whisper mishears words — `navel gazing`
 * came out as `Mabel gazing`, `core narrative` as `poor narrative`, `the crisis` as `the prices` —
 * and until now nothing in the repository could change a caption's characters. `resplit.ts`
 * deliberately cannot: it verifies the concatenation byte for byte and refuses otherwise.
 *
 * A sentence's text is the key to three separate things, and a correction detaches all three:
 *
 * | keyed by the sentence | what this does |
 * |---|---|
 * | `index.zh.json` | moves the entry to the new key, and prints it for review — see the note in `lib/retext.ts`. With `--drop-translation`, deletes it for `translate.ts` to redo |
 * | `index.words.json` | moves it when the word count is unchanged; drops it when it is not, because the offsets would then describe the wrong words |
 * | a line that already reads `--to` | the existing line's translation stays and the old one goes; both lines' word times move under `repeats`, in line order (TASKS #237) |
 * | `units.sentence_text` | **reports, never repairs.** A saved expression is the one thing here that cannot be regenerated |
 *
 * The units check follows `resplit.ts --check-units`: it warns and never blocks, it sends only
 * `unitsQuery` from `lib/unit-anchors.ts`, and anything that stops the check itself — no
 * `DATABASE_URL`, an unreachable endpoint — is reported and stepped over, because the content
 * pipeline has to run with Neon unreachable.
 */
import { neon } from "@neondatabase/serverless"
import { existsSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"

import { TRANSLATION_FILE } from "../shared/language.ts"
import { readCsv, writeCsv } from "./lib/csv.ts"
import { checkDatabaseUrl, describe } from "./lib/db-errors.ts"
import { warnNotesLost } from "./lib/read-notes.ts"
import { applyRetext, changedSpan, planRetext, planRetextBatch, rekeyRetext, verifyRetext } from "./lib/retext.ts"
import { type AnchorProblem, checkAnchor, toAnchorUnit, unitsQuery } from "./lib/unit-anchors.ts"

const BASE = "public/podcast-folder"
const USAGE = [
  'usage: node --env-file=.env.local scripts/retext.ts <slug> [--line <n>] --from "<line>" --to "<corrected>" [--drop-translation] [--apply]',
  "       node --env-file=.env.local scripts/retext.ts <slug> --batch <entries.json> [--apply] [--unchecked-ok]",
].join("\n")

/*
 * Walked rather than searched. `indexOf` finds the *first* occurrence, so a slug that happened to
 * equal one of the sentences would be read as that flag's value and the slug would go missing —
 * an argument parser that is wrong only for certain inputs is worse than one that is simply strict.
 */
const args = process.argv.slice(2)
let APPLY = false
let DROP_ZH = false
let UNCHECKED_OK = false
let slug: string | null = null
let from: string | null = null
let to: string | null = null
let line: number | undefined
let batchPath: string | null = null

for (let i = 0; i < args.length; i++) {
  if (args[i] === "--apply") APPLY = true
  else if (args[i] === "--drop-translation") DROP_ZH = true
  else if (args[i] === "--unchecked-ok") UNCHECKED_OK = true
  else if (args[i] === "--from") from = args[++i] ?? null
  else if (args[i] === "--to") to = args[++i] ?? null
  else if (args[i] === "--line") line = Number(args[++i])
  else if (args[i] === "--batch") batchPath = args[++i] ?? null
  else if (!args[i].startsWith("--") && slug === null) slug = args[i]
}

if (!slug || (batchPath === null && (!from || !to))) {
  console.error(USAGE)
  process.exit(1)
}

const dir = join(BASE, slug)
const csvPath = join(dir, "index.csv")
const zhPath = join(dir, TRANSLATION_FILE)
const wordsPath = join(dir, "index.words.json")

if (!existsSync(csvPath)) {
  console.error(`✗ ${slug}: no ${csvPath}`)
  process.exit(1)
}

const rows = readCsv(csvPath)
const zhFile = existsSync(zhPath) ? JSON.parse(readFileSync(zhPath, "utf-8")) : null
const wordsFile = existsSync(wordsPath) ? JSON.parse(readFileSync(wordsPath, "utf-8")) : null
const { words, repeats, apple, ...meta } = wordsFile ?? {}

if (batchPath !== null) {
  const entries = existsSync(batchPath) ? JSON.parse(readFileSync(batchPath, "utf-8")) : null
  if (!Array.isArray(entries) || entries.some(e => typeof e?.from !== "string" || typeof e?.to !== "string")) {
    console.error(`✗ ${batchPath}: expected a JSON array of {line?, from, to, dropTranslation?}`)
    process.exit(1)
  }

  let units: ReturnType<typeof toAnchorUnit>[] | null = null
  const url = process.env.DATABASE_URL
  const urlProblem = checkDatabaseUrl(url, "scripts/retext.ts")
  if (urlProblem) {
    console.log(`! saved expressions not checked — ${urlProblem}`)
  } else {
    try {
      const { text, params } = unitsQuery([slug], null)
      units = (await neon(url!).query(text, params)).map(toAnchorUnit)
      console.log(`✓ ${units.length} saved expression(s) in ${slug}, checked against every entry`)
    } catch (error) {
      console.log(`! saved expressions not checked — ${describe(error)}`)
    }
  }
  if (units === null && UNCHECKED_OK)
    console.log(`  --unchecked-ok: applying anyway, as for an episode nobody can have saved from`)

  const result = planRetextBatch({
    rows,
    entries,
    translations: zhFile?.translations ?? {},
    words: words ?? {},
    repeats: repeats ?? {},
    apple: apple ?? {},
    units,
    uncheckedOk: UNCHECKED_OK,
  })
  if (!urlProblem) await warnNotesLost(url, slug, rows, result.rows, "")

  const MARK = { applied: "✓", refused: "✗", orphan: "⚠", unchecked: "!" }
  for (const o of result.outcomes) {
    const where = o.plan ? `L${o.plan.lineIndex + 1} ${o.plan.row.startTime}` : `L${o.entry.line ?? "?"}`
    const span = changedSpan(o.entry.from, o.entry.to)
    const change =
      `${span.truncatedBefore ? "…" : ""}${span.before ? `${span.before} ` : ""}[${span.removed} → ${span.added}]` +
      `${span.after ? ` ${span.after}` : ""}${span.truncatedAfter ? "…" : ""}`
    console.log(`\n${MARK[o.status]} ${where}  ${o.status === "applied" ? change : `${o.status}: ${change}`}`)
    if (o.problem) console.log(`    ${o.problem}`)
    if (o.status === "orphan")
      for (const unit of o.orphaned)
        console.log(`    would orphan saved ${JSON.stringify(unit.selectedText ?? unit.sentenceText)}`)
    if (o.status !== "applied") continue
    const wordNote = o.plan.words === "drop" ? " · word times dropped" : ""
    if (o.plan.into)
      console.log(`    line ${o.plan.lineIndex + 1} now repeats an existing line · word times moved under repeats`)
    if (o.plan.zh === "existing") console.log(`    zh of the existing line kept  ${o.translation}${wordNote}`)
    else if (o.plan.zh === "move") console.log(`    zh kept  ${o.translation}${wordNote}`)
    else if (o.plan.zh === "drop") console.log(`    zh dropped${wordNote}`)
    else console.log(`    no translation${wordNote}`)
  }

  const count = (status: string) => result.outcomes.filter(o => o.status === status).length
  const applied = result.outcomes.filter(o => o.status === "applied")
  const zhDropped = applied.filter(o => o.plan.zh === "drop").length
  const wordsDropped = applied.filter(o => o.plan.words === "drop").length
  console.log(
    `\napplied ${applied.length} · orphan ${count("orphan")} · refused ${count("refused")} · unchecked ${count("unchecked")}` +
      ` · translations dropped ${zhDropped} · word times dropped ${wordsDropped}`,
  )

  if (!APPLY) {
    console.log(`Dry run. Re-run with --apply to write the ${applied.length} applied.`)
    process.exit(0)
  }
  if (!applied.length) {
    console.log(`Nothing to write.`)
    process.exit(0)
  }

  const timestampMoved =
    result.rows.length !== rows.length ||
    rows.some((row, i) => row.startTime !== result.rows[i].startTime || row.endTime !== result.rows[i].endTime)
  const textsChanged = rows.filter((row, i) => row.text !== result.rows[i].text).length
  if (timestampMoved || textsChanged > applied.length) {
    console.error(`\n✗ refusing to write: ${timestampMoved ? "a timestamp moved" : `${textsChanged} texts changed`}`)
    process.exit(1)
  }

  writeCsv(csvPath, result.rows)
  if (zhFile) writeFileSync(zhPath, `${JSON.stringify({ ...zhFile, translations: result.translations }, null, 2)}\n`)
  if (wordsFile) writeFileSync(wordsPath, `${JSON.stringify({ ...meta, ...result.timings }, null, 0)}\n`)

  console.log(`✓ written: ${applied.length} line(s). Next:`)
  if (zhDropped) console.log(`  node scripts/translate.ts ${slug}`)
  if (wordsDropped)
    console.log(
      `  node scripts/words.ts ${slug} --fill, then node scripts/apple-words.ts ${slug} --dry-run, then node scripts/retime.ts ${slug} --dry-run`,
    )
  console.log(`  node --env-file=.env.local scripts/check-units.ts ${slug}`)
  console.log(`  pnpm test:scripts`)
  process.exit(0)
}

const plan = planRetext({
  rows,
  from,
  to,
  line,
  hasZh: Boolean(zhFile?.translations?.[from!]),
  hasZhTo: Boolean(zhFile?.translations?.[to!]),
  timings: wordsFile,
  dropZh: DROP_ZH,
})

if (!plan.ok) {
  console.error(`✗ ${slug}: ${plan.problem}`)
  process.exit(1)
}

console.log(`${slug}  line ${plan.lineIndex + 1}  ${plan.row.startTime} → ${plan.row.endTime}`)
console.log(`  −  ${JSON.stringify(from)}`)
console.log(`  +  ${JSON.stringify(to)}`)
console.log(`  words ${plan.fromWords} → ${plan.toWords}`)

if (plan.into) console.log(`  another line already reads that; both will be timed per occurrence under repeats`)

if (plan.zh === "existing") {
  console.log(`\n  the existing line's translation stays:`)
  console.log(`     kept: ${zhFile.translations[to!]}`)
  if (!plan.shared) console.log(`     gone: ${zhFile.translations[from!] ?? "(none)"}`)
} else if (plan.zh === "move") {
  console.log(`\n  translation carried over unchanged — check it still reads right:`)
  console.log(`     ${zhFile.translations[from!]}`)
} else if (plan.zh === "drop") {
  console.log(`\n  translation DROPPED — run: node scripts/translate.ts ${slug}`)
  console.log(`     was: ${zhFile.translations[from!]}`)
} else if (plan.zh === "absent") {
  console.log(`\n  no translation for this line`)
}

if (plan.words === "move") console.log(`  word times carried over (same word count, so every offset still fits)`)
else if (plan.words === "drop")
  console.log(
    `  ⚠ word times DROPPED — the count changed. Re-run: node scripts/words.ts ${slug} --fill, then apple-words.ts --dry-run, then retime.ts --dry-run`,
  )
else console.log(`  no word times for this line`)

/*
 * What this would detach in the database. Warns, never blocks — the same rule resplit.ts follows,
 * and for the same reason: a correction can be right even when it orphans something, but doing it
 * without knowing must not be possible.
 */
const url = process.env.DATABASE_URL
const urlProblem = checkDatabaseUrl(url, "scripts/retext.ts")
let orphaned: { unit: ReturnType<typeof toAnchorUnit>; problem: AnchorProblem | undefined }[] = []

if (urlProblem) {
  console.log(`\n  ! saved expressions not checked — ${urlProblem}`)
} else {
  try {
    const { text, params } = unitsQuery([slug], null)
    const units = (await neon(url!).query(text, params)).map(toAnchorUnit)
    const after = applyRetext(rows, plan.lineIndex, to!)
    orphaned = units
      .map(unit => ({ unit, problem: checkAnchor(unit, after).find(p => p.kind === "orphaned") }))
      .filter(({ problem }) => problem)

    if (!orphaned.length) {
      console.log(`\n  ✓ ${units.length} saved expression(s) here, none orphaned by this correction`)
    } else {
      console.log(`\n  ⚠ this would orphan ${orphaned.length} of ${units.length} saved expression(s):`)
      for (const { unit } of orphaned) {
        console.log(`     host  ${JSON.stringify(unit.sentenceText)}`)
        if (unit.selectedText !== null) console.log(`     saved ${JSON.stringify(unit.selectedText)}`)
      }
      console.log(`     They are not repaired here. Re-save them, or edit sentence_text by hand once you have`)
      console.log(`     confirmed the new line is the right home.`)
    }
  } catch (error) {
    console.log(`\n  ! saved expressions not checked — ${describe(error)}`)
  }
  await warnNotesLost(url, slug, rows, applyRetext(rows, plan.lineIndex, to!), "  ")
}

if (!APPLY) {
  console.log(`\nDry run. Re-run with --apply to write.`)
  process.exit(0)
}

const after = applyRetext(rows, plan.lineIndex, to!)

// Checked against the input, not trusted to the code that produced it. A moved timestamp here would
// offset a caption against the audio with nothing to report it.
const violations = verifyRetext(rows, after, plan.lineIndex, to!)
if (violations.length) {
  console.error(`\n✗ refusing to write:`)
  for (const v of violations) console.error(`   ${v}`)
  process.exit(1)
}

writeCsv(csvPath, after)

const rekeyed = rekeyRetext({
  rows,
  after,
  plan,
  from,
  to,
  translations: zhFile?.translations ?? {},
  timings: wordsFile ?? { words: {} },
})

if (zhFile && plan.zh !== "absent") {
  writeFileSync(zhPath, `${JSON.stringify({ ...zhFile, translations: rekeyed.translations }, null, 2)}\n`)
}

if (wordsFile) {
  writeFileSync(wordsPath, `${JSON.stringify(rekeyed.timings, null, 0)}\n`)
}

console.log(`\n✓ written. Confirm nothing was orphaned:`)
console.log(`  node --env-file=.env.local scripts/check-units.ts ${slug}`)
if (plan.zh === "drop") console.log(`  node scripts/translate.ts ${slug}`)
console.log(`  pnpm test:scripts`)
